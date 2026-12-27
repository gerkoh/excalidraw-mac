import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  copyVideoForDrawing,
  createVideoProtocolHandler,
  existingFolderOf,
  locateVideo,
  videoProblem,
} = require("./videoFile");
const { fileLink, videoUrl } = require("../shared/videoLink.mjs");

// the start of a QuickTime file, then bytes that say where they are
const videoBytes = (length = 64) => {
  const bytes = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) bytes[i] = i % 251;
  Buffer.from("\0\0\0\x14ftypqt  ", "latin1").copy(bytes);
  return bytes;
};

let dir;
const put = (name, content = videoBytes()) => {
  const target = path.join(dir, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
};

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-")));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("videoProblem", () => {
  it("passes a video and says what is wrong with anything else", async () => {
    expect(await videoProblem(put("a.mov"), fs)).toBeNull();
    expect(await videoProblem(path.join(dir, "gone.mov"), fs)).toBe("missing");
    expect(await videoProblem(path.join(dir, "no-folder", "a.mov"), fs)).toBe("missing");
    expect(await videoProblem("relative/a.mov", fs)).toBe("missing");
    // a text file renamed, an empty file, a recording with nothing written yet
    expect(await videoProblem(put("notes.mov", "just some words"), fs)).toBe("not-video");
    expect(await videoProblem(put("empty.mp4", ""), fs)).toBe("not-video");
    // a video's bytes under a name that isn't a video's
    expect(await videoProblem(put("secret.txt"), fs)).toBe("not-video");
    fs.mkdirSync(path.join(dir, "folder.mov"));
    expect(await videoProblem(path.join(dir, "folder.mov"), fs)).toBe("not-video");
    const locked = put("locked.mov");
    fs.chmodSync(locked, 0o000);
    expect(await videoProblem(locked, fs)).toBe("unreadable");
  });
});

describe("existingFolderOf", () => {
  it("is the folder a missing video was in, when that folder is still there", async () => {
    put("takes/other.mov");
    expect(await existingFolderOf(path.join(dir, "takes/gone.mov"), fs)).toBe(
      path.join(dir, "takes"),
    );
    expect(await existingFolderOf(path.join(dir, "no-folder/gone.mov"), fs)).toBeNull();
    // a file where the folder should be, and what isn't a full path
    expect(await existingFolderOf(path.join(dir, "takes/other.mov/x.mov"), fs)).toBeNull();
    expect(await existingFolderOf("takes/gone.mov", fs)).toBeNull();
    expect(await existingFolderOf(undefined, fs)).toBeNull();
  });
});

describe("locateVideo", () => {
  it("finds a video by its full path, and says where it is beside the drawing", async () => {
    const video = put("drawings/excalidraw-videos/plan/take 1.mov");
    const drawingPath = path.join(dir, "drawings/plan.excalidraw");
    expect(await locateVideo({ link: fileLink(video), drawingPath }, fs)).toEqual({
      status: "ok",
      path: video,
      link: fileLink(video),
      url: videoUrl(video),
      relativePath: "excalidraw-videos/plan/take 1.mov",
    });
    // a video outside the drawing's folder, or in an Untitled drawing, has only its full path
    const outside = path.join(dir, "elsewhere/plan.excalidraw");
    expect(
      (await locateVideo({ link: fileLink(video), drawingPath: outside }, fs)).relativePath,
    ).toBeNull();
    expect((await locateVideo({ link: fileLink(video) }, fs)).relativePath).toBeNull();
  });

  it("looks beside the drawing first, so a folder moved with its videos still plays", async () => {
    const moved = put("new-home/videos/take.mov");
    const found = await locateVideo(
      {
        link: fileLink(path.join(dir, "old-home/videos/take.mov")),
        relativePath: "videos/take.mov",
        drawingPath: path.join(dir, "new-home/plan.excalidraw"),
      },
      fs,
    );
    expect(found).toMatchObject({ status: "ok", path: moved, link: fileLink(moved) });
  });

  it("falls back to the full path when the video isn't beside the drawing", async () => {
    const video = put("recordings/take.mov");
    const found = await locateVideo(
      {
        link: fileLink(video),
        relativePath: "videos/take.mov",
        drawingPath: path.join(dir, "moved/plan.excalidraw"),
      },
      fs,
    );
    expect(found).toMatchObject({ status: "ok", path: video });
  });

  it("reports a video that has gone, with where it was", async () => {
    const gone = path.join(dir, "gone.mov");
    expect(await locateVideo({ link: fileLink(gone) }, fs)).toEqual({
      status: "missing",
      path: gone,
    });
    expect(await locateVideo({ link: "https://example.com/a.mov" }, fs)).toEqual({
      status: "missing",
      path: null,
    });
    expect(await locateVideo(undefined, fs)).toEqual({ status: "missing", path: null });
  });

  it("never follows a place 'beside the drawing' that climbs out of its folder", async () => {
    put("private/secret.mov");
    const found = await locateVideo(
      {
        link: fileLink(path.join(dir, "gone.mov")),
        relativePath: "../private/secret.mov",
        drawingPath: path.join(dir, "drawings/plan.excalidraw"),
      },
      fs,
    );
    expect(found.status).toBe("missing");
  });
});

describe("createVideoProtocolHandler", () => {
  const handler = createVideoProtocolHandler({ fs });
  const ask = (filePath, init) => handler(new globalThis.Request(videoUrl(filePath), init));
  const body = async (response) => Buffer.from(await response.arrayBuffer());

  it("serves the whole video when no range is asked for", async () => {
    const video = put("a b.mov", videoBytes(1000));
    const response = await ask(video);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-length")).toBe("1000");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect((await body(response)).equals(videoBytes(1000))).toBe(true);
  });

  cases([
    ["bytes=0-99", 0, 99],
    ["bytes=100-", 100, 999],
    ["bytes=990-5000", 990, 999],
    ["bytes=-10", 990, 999],
    ["bytes=-5000", 0, 999],
    ["bytes=999-999", 999, 999],
  ])(
    "serves the part of the video asked for, which seeking needs: %s",
    async (range, start, end) => {
      const video = put("clip.webm", videoBytes(1000));
      const response = await ask(video, { headers: { range } });
      expect(response.status).toBe(206);
      expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/1000`);
      expect(response.headers.get("content-length")).toBe(String(end - start + 1));
      expect((await body(response)).equals(videoBytes(1000).subarray(start, end + 1))).toBe(true);
    },
  );

  cases(["bytes=1000-", "bytes=5-2", "bytes=-0", "bytes=-", "lines=1-2", "bytes=a-b"])(
    "refuses a range the video doesn't have: %s",
    async (range) => {
      const response = await ask(put("clip.mp4", videoBytes(1000)), { headers: { range } });
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */1000");
    },
  );

  it("serves nothing but videos", async () => {
    expect((await ask(path.join(dir, "gone.mov"))).status).toBe(404);
    // a file that is not a video, whatever it is called
    expect((await ask(put("notes.mov", "a private note"))).status).toBe(403);
    expect((await ask(put("id_rsa"))).status).toBe(403);
    expect((await ask(put("a.mov"), { method: "POST" })).status).toBe(403);
    const elsewhere = await handler(
      new globalThis.Request(`excalidraw-video://other${put("b.mov")}`),
    );
    expect(elsewhere.status).toBe(403);
    // a path that climbs is the path it climbs to, and is judged as that
    const climbed = await handler(
      new globalThis.Request(`excalidraw-video://local${dir}/sub/%2E%2E/notes.mov`),
    );
    expect(climbed.status).toBe(403);
  });
});

describe("copyVideoForDrawing", () => {
  const drawings = () => path.join(dir, "drawings");
  const copy = (source, drawingPath, baseDir = drawings()) =>
    copyVideoForDrawing({ source, drawingPath, baseDir }, fs);

  it("copies the video into a folder named after the drawing, under excalidraw-videos", async () => {
    const source = put("agent/out/take.mov", videoBytes(300));
    const result = await copy(source, path.join(drawings(), "Login flow.excalidraw"));
    const target = path.join(drawings(), "excalidraw-videos", "Login flow", "take.mov");
    expect(result).toEqual({ path: target, copied: true });
    expect(fs.readFileSync(target).equals(videoBytes(300))).toBe(true);
    // the agent's own file is left alone
    expect(fs.existsSync(source)).toBe(true);
  });

  it("copies the same file once, and never writes over a different one with its name", async () => {
    const drawing = path.join(drawings(), "plan.excalidraw");
    const folder = path.join(drawings(), "excalidraw-videos", "plan");
    const first = put("v1/take.mov", videoBytes(300));
    await copy(first, drawing);
    expect(await copy(first, drawing)).toEqual({
      path: path.join(folder, "take.mov"),
      copied: false,
    });
    // a second version recorded under the same name
    const second = put("v2/take.mov", videoBytes(500));
    expect(await copy(second, drawing)).toEqual({
      path: path.join(folder, "take-1.mov"),
      copied: true,
    });
    const third = put("v3/take.mov", videoBytes(700));
    expect((await copy(third, drawing)).path).toBe(path.join(folder, "take-2.mov"));
    expect(fs.statSync(path.join(folder, "take.mov")).size).toBe(300);
    expect(fs.readdirSync(folder).sort()).toEqual(["take-1.mov", "take-2.mov", "take.mov"]);
  });

  it("uses Untitled for a drawing with no file, and the drawing's folder with no drawings folder", async () => {
    const source = put("out/take.mov");
    expect((await copy(source, null)).path).toBe(
      path.join(drawings(), "excalidraw-videos", "Untitled", "take.mov"),
    );
    const drawing = path.join(dir, "project", "notes.excalidraw");
    expect((await copy(source, drawing, null)).path).toBe(
      path.join(dir, "project", "excalidraw-videos", "notes", "take.mov"),
    );
  });

  it("links a video where it is when it is already in the videos folder, or there is nowhere to copy to", async () => {
    const inside = put("drawings/excalidraw-videos/older/take.mov");
    expect(await copy(inside, path.join(drawings(), "plan.excalidraw"))).toEqual({
      path: inside,
      copied: false,
    });
    const source = put("out/take.mov");
    expect(await copy(source, null, null)).toEqual({ path: source, copied: false });
  });

  it("says so and leaves nothing behind when the copy fails", async () => {
    const source = put("out/take.mov");
    const failing = {
      ...fs,
      promises: {
        ...fs.promises,
        copyFile: async (_from, to) => {
          fs.writeFileSync(to, "half");
          throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        },
      },
    };
    await expect(
      copyVideoForDrawing(
        { source, drawingPath: path.join(drawings(), "plan.excalidraw"), baseDir: drawings() },
        failing,
      ),
    ).rejects.toThrow(/Could not copy the video.*no space left/);
    expect(fs.readdirSync(path.join(drawings(), "excalidraw-videos", "plan"))).toEqual([]);
  });
});
