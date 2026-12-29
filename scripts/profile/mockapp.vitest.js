// The stand-in app of `npm run profile`: the real request handler (handleMcpRequest) behind
// Unix sockets, one fresh "app" per socket, so headless agents can be profiled without a
// built app. It runs under Vitest for jsdom and the real @excalidraw/excalidraw, with its own
// config (vitest.config.mjs here); it is not a test and `npm test` doesn't include it.
// profile.mjs starts it, and it serves until a file called STOP appears in PROFILE_DIR.
import { it, vi } from "vitest";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import "../../excalidraw-app/src/test/excalidrawTextStubs";

const { handleMcpRequest } = await import("../../excalidraw-app/src/assistant/handleMcpRequest");

const DIR = process.env.PROFILE_DIR;
const COUNT = Number(process.env.PROFILE_COUNT ?? 1);
const RENDER = path.join(DIR, "render.sock");

const rasterise = (req) =>
  new Promise((resolve, reject) => {
    const c = net.createConnection(RENDER);
    let buf = "";
    c.setEncoding("utf8");
    c.on("connect", () => c.write(`${JSON.stringify(req)}\n`));
    c.on("data", (d) => (buf += d));
    c.on("end", () => {
      try {
        const r = JSON.parse(buf);
        r.error ? reject(new Error(r.error)) : resolve(r.data);
      } catch (e) {
        reject(e);
      }
    });
    c.on("error", reject);
  });

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// A plain picture of the elements: enough for an agent to judge layout and read labels.
const toSvg = (elements, files, maxSide) => {
  let x1 = Infinity,
    y1 = Infinity,
    x2 = -Infinity,
    y2 = -Infinity;
  const grow = (x, y) => {
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
  };
  for (const e of elements) {
    if (e.points?.length) for (const [px, py] of e.points) grow(e.x + px, e.y + py);
    else {
      grow(e.x, e.y - (e.type === "frame" ? 30 : 0));
      grow(e.x + (e.width || 0), e.y + (e.height || 0));
    }
  }
  const pad = 20;
  x1 -= pad;
  y1 -= pad;
  x2 += pad;
  y2 += pad;
  const w = x2 - x1,
    h = y2 - y1;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const parts = [];
  const order = [...elements].sort(
    (a, b) => (a.type === "frame" ? -1 : 0) - (b.type === "frame" ? -1 : 0),
  );
  for (const e of order) {
    const stroke = e.strokeColor ?? "#1e1e1e";
    const fill =
      e.backgroundColor && e.backgroundColor !== "transparent" ? e.backgroundColor : "none";
    const dash =
      e.strokeStyle === "dashed"
        ? ' stroke-dasharray="8 6"'
        : e.strokeStyle === "dotted"
          ? ' stroke-dasharray="2 5"'
          : "";
    const sw = e.strokeWidth ?? 2;
    const common = `stroke="${stroke}" stroke-width="${sw}" fill="${fill}"${dash}`;
    if (e.type === "frame") {
      parts.push(
        `<rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" rx="8" stroke="#999" fill="#fff"/>`,
      );
      parts.push(
        `<text x="${e.x}" y="${e.y - 8}" font-size="20" fill="#666" font-family="sans-serif">${esc(e.name ?? "Frame")}</text>`,
      );
    } else if (e.type === "rectangle") {
      parts.push(
        `<rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" rx="${e.roundness ? 10 : 0}" ${common}/>`,
      );
    } else if (e.type === "ellipse") {
      parts.push(
        `<ellipse cx="${e.x + e.width / 2}" cy="${e.y + e.height / 2}" rx="${e.width / 2}" ry="${e.height / 2}" ${common}/>`,
      );
    } else if (e.type === "diamond") {
      const cx = e.x + e.width / 2,
        cy = e.y + e.height / 2;
      parts.push(
        `<polygon points="${cx},${e.y} ${e.x + e.width},${cy} ${cx},${e.y + e.height} ${e.x},${cy}" ${common}/>`,
      );
    } else if (e.type === "text") {
      const lines = String(e.text ?? "").split("\n");
      const fs_ = e.fontSize ?? 20;
      const anchor =
        e.textAlign === "center" ? "middle" : e.textAlign === "right" ? "end" : "start";
      const tx =
        e.textAlign === "center"
          ? e.x + e.width / 2
          : e.textAlign === "right"
            ? e.x + e.width
            : e.x;
      lines.forEach((line, i) =>
        parts.push(
          `<text x="${tx}" y="${e.y + fs_ * (i + 0.85) * 1.2}" font-size="${fs_}" text-anchor="${anchor}" fill="${stroke}" font-family="sans-serif">${esc(line)}</text>`,
        ),
      );
    } else if (e.type === "arrow" || e.type === "line" || e.type === "freedraw") {
      const pts = (e.points ?? []).map(([px, py]) => `${e.x + px},${e.y + py}`).join(" ");
      const head = e.type === "arrow" && e.endArrowhead ? ' marker-end="url(#ah)"' : "";
      parts.push(
        `<polyline points="${pts}" stroke="${stroke}" stroke-width="${sw}" fill="none"${dash}${head}/>`,
      );
    } else if (e.type === "image") {
      const f = files[e.fileId];
      if (f?.dataURL && f.dataURL.length > 200) {
        parts.push(
          `<image x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" preserveAspectRatio="none" href="${f.dataURL}"/>`,
        );
      } else {
        parts.push(
          `<rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" stroke="#888" fill="#dde6f0"/>`,
        );
        parts.push(
          `<text x="${e.x + 10}" y="${e.y + 30}" font-size="18" fill="#456" font-family="sans-serif">[picture${e.customData?.description ? `: ${esc(e.customData.description)}` : ""}]</text>`,
        );
      }
    } else if (e.type === "embeddable") {
      parts.push(
        `<rect x="${e.x}" y="${e.y}" width="${e.width}" height="${e.height}" stroke="#888" fill="#222"/>`,
      );
      parts.push(
        `<text x="${e.x + 10}" y="${e.y + 30}" font-size="18" fill="#fff" font-family="sans-serif">[video]</text>`,
      );
    }
  }
  const W = Math.max(40, w * scale),
    H = Math.max(40, h * scale);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${x1} ${y1} ${w} ${h}"><defs><marker id="ah" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 z" fill="#1e1e1e"/></marker></defs>${parts.join("")}</svg>`,
    width: W,
    height: H,
  };
};

const makeApp = () => {
  const apis = new Map();
  const fakeApi = () => {
    let scene = [];
    let files = {};
    let appState = {
      width: 1400,
      height: 900,
      isLoading: false,
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
      selectedElementIds: {},
    };
    const api = {
      currentSlide: null,
      getSceneElementsIncludingDeleted: () => scene,
      getSceneElements: () => scene.filter((e) => !e.isDeleted),
      getAppState: () => appState,
      getFiles: () => files,
      getCurrentSlideId: () => api.currentSlide,
      updateScene(update) {
        if (update.elements) scene = update.elements;
        if (update.appState) appState = { ...appState, ...update.appState };
      },
      scrollToContent: () => {},
      addFiles: (list) => {
        for (const f of list) files[f.id] = f;
      },
    };
    return api;
  };
  let n = 1;
  const session = { activeId: "tab-1", tabs: [{ id: "tab-1", filePath: null, dirty: false }] };
  apis.set("tab-1", fakeApi());
  const isEmptyTab = (tab) => !tab.filePath && apis.get(tab.id).getSceneElements().length === 0;
  const ctx = {
    getSession: () => session,
    getConfig: () => ({ imageMaxSide: 3840 }),
    waitForApi: async (tabId) => apis.get(tabId),
    markAssistantEdit: (tabId) => {
      const tab = session.tabs.find((t) => t.id === tabId);
      if (tab && !tab.filePath) tab.dirty = true;
    },
    outline: () => {},
    selectTab: (tabId) => {
      session.activeId = tabId;
    },
    isEmptyTab,
    addTab: () => {
      const blank = session.tabs.find(isEmptyTab);
      if (blank) {
        session.activeId = blank.id;
        return blank.id;
      }
      if (session.tabs.length >= 8) return null;
      n += 1;
      const id = `tab-${n}`;
      session.tabs.push({ id, filePath: null, dirty: false });
      apis.set(id, fakeApi());
      session.activeId = id;
      return id;
    },
    closeTab: (tabId) => {
      session.tabs = session.tabs.filter((t) => t.id !== tabId);
      if (session.activeId === tabId) session.activeId = session.tabs[0].id;
    },
    saveTabTo: async (tabId, filePath) => {
      const tab = session.tabs.find((t) => t.id === tabId);
      tab.filePath = filePath;
      tab.dirty = false;
      return filePath;
    },
    openPath: async () => {
      throw new Error("Cannot read that file.");
    },
    loadFonts: async () => {},
    tableFonts: async () => "",
    renderDrawing: async (
      api,
      { format = "png", maxSide = 1600, elements = api.getSceneElements() } = {},
    ) => {
      if (elements.length === 0) throw new Error("The drawing is empty.");
      const pic = toSvg(elements, api.getFiles(), Math.min(maxSide ?? 1600, 1100));
      if (format === "svg") return { data: pic.svg, width: pic.width, height: pic.height };
      return { data: await rasterise(pic), width: pic.width, height: pic.height };
    },
    loadImage: async (data, mimeType) => ({
      file: {
        id: `f${Math.random().toString(16).slice(2).padEnd(39, "0")}`,
        mimeType,
        dataURL: `data:${mimeType};base64,${data}`,
        created: 1,
      },
      width: 1440,
      height: 900,
    }),
    imageSize: async () => ({ width: 1440, height: 900 }),
    locateVideo: async ({ link }) => {
      const p = decodeURIComponent(link.replace(/^file:\/\//, ""));
      const name = p.split("/").pop();
      return {
        status: "ok",
        path: `/Users/you/Drawings/excalidraw-videos/review/${name}`,
        link: `file:///Users/you/Drawings/excalidraw-videos/review/${name}`,
        url: "excalidraw-video://local/x",
        relativePath: `excalidraw-videos/review/${name}`,
      };
    },
    probeVideo: async () => ({ width: 1920, height: 1080, seconds: 41.5 }),
    playbackOf: () => ({ at: 12.4, length: 41.5, playing: false }),
  };
  return { ctx, session, apis };
};

const SCENARIOS = {
  blank: async () => {},
  // a saved deck: two sections and a loose slide; the user has picked the wordy slide and a box on it
  deck: async ({ ctx, session, apis }) => {
    session.tabs[0].filePath = "/Users/you/Drawings/checkout-review.excalidraw";
    const call = (m, p) => handleMcpRequest(ctx, m, p);
    await call("draw_diagram", {
      title: "Checkout today",
      section: "Problem",
      image: false,
      nodes: [
        { id: "cart", label: "Cart", actor: "Customer", kind: "start" },
        { id: "pay", label: "Payment form", actor: "Customer" },
        { id: "api", label: "Orders API", actor: "Backend" },
        { id: "queue", label: "Queue", actor: "Backend", kind: "data" },
        { id: "worker", label: "Worker", actor: "Backend" },
      ],
      edges: [
        { from: "cart", to: "pay" },
        { from: "pay", to: "api" },
        { from: "api", to: "queue" },
        { from: "queue", to: "worker" },
      ],
    });
    const b = await call("draw_diagram", {
      title: "Where payments fail",
      section: "Problem",
      image: false,
      direction: "TB",
      nodes: [
        {
          id: "api",
          label:
            "The Orders API receives the payment request from the browser and validates every field of the cart before doing anything else",
        },
        {
          id: "charge",
          label:
            "It then calls the card processor synchronously and waits up to thirty seconds for an answer while holding a database transaction open",
          highlight: true,
        },
        {
          id: "timeout",
          label:
            "When the processor is slow the request times out and the customer sees a generic error although the card may have been charged",
          kind: "decision",
        },
        {
          id: "retry",
          label:
            "The customer retries and is sometimes charged twice because nothing records that the first attempt is still in flight",
        },
      ],
      edges: [
        { from: "api", to: "charge" },
        { from: "charge", to: "timeout" },
        { from: "timeout", to: "retry", label: "customer clicks pay again" },
      ],
    });
    await call("draw_diagram", {
      title: "Retry with an idempotency key",
      section: "Design",
      image: false,
      nodes: [
        { id: "pay", label: "Payment form", actor: "Customer" },
        { id: "key", label: "Idempotency key", kind: "data" },
        { id: "api", label: "Orders API", actor: "Backend" },
        { id: "retry", label: "Retry", actor: "Backend" },
        { id: "proc", label: "Card processor", actor: "External" },
      ],
      edges: [
        { from: "pay", to: "api" },
        { from: "pay", to: "key", style: "dashed" },
        { from: "api", to: "proc" },
        { from: "proc", to: "retry", label: "timeout" },
        { from: "retry", to: "proc" },
      ],
    });
    await call("draw_diagram", {
      title: "Rollout",
      section: "Design",
      image: false,
      nodes: [
        { id: "flag", label: "Feature flag 5%" },
        { id: "watch", label: "Watch double charges" },
        { id: "all", label: "100%", kind: "end" },
      ],
      edges: [
        { from: "flag", to: "watch" },
        { from: "watch", to: "all" },
      ],
    });
    await call("draw_diagram", {
      title: "Old queue design (reference)",
      image: false,
      nodes: [
        { id: "q1", label: "Queue" },
        { id: "w1", label: "Worker" },
        { id: "dlq", label: "Dead letters", kind: "data" },
      ],
      edges: [
        { from: "q1", to: "w1" },
        { from: "w1", to: "dlq", label: "3 failures" },
      ],
    });
    await call("arrange_slides", {});
    const api = apis.get("tab-1");
    api.currentSlide = b.slide;
    const box =
      api
        .getSceneElements()
        .find(
          (e) =>
            e.type !== "text" &&
            e.type !== "frame" &&
            e.frameId === b.slide &&
            (e.strokeWidth ?? 0) >= 4,
        ) ?? api.getSceneElements().find((e) => e.frameId === b.slide && e.type === "rectangle");
    api.updateScene({ appState: { selectedElementIds: { [box.id]: true } } });
    const [fx1, fy1] = [
      api.getSceneElements().find((e) => e.id === b.slide).x,
      api.getSceneElements().find((e) => e.id === b.slide).y,
    ];
    api.updateScene({ appState: { scrollX: -fx1 + 40, scrollY: -fy1 + 60 } });
  },
  // a deck in a mess: a slide dragged over another, loose notes on no slide
  messy: async (app) => {
    await SCENARIOS.deck(app);
    const { ctx, apis } = app;
    const api = apis.get("tab-1");
    const frames = api.getSceneElements().filter((e) => e.type === "frame");
    const dx = frames[2].x + 120 - frames[3].x,
      dy = frames[2].y + 80 - frames[3].y;
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((e) =>
          e.id === frames[3].id || e.frameId === frames[3].id
            ? { ...e, x: e.x + dx, y: e.y + dy }
            : e,
        ),
    });
    await handleMcpRequest(ctx, "add_elements", {
      elements: [
        { type: "text", x: -600, y: 1200, text: "ask finance about refunds" },
        { type: "text", x: -600, y: 1250, text: "double charge count: 41 last month" },
        { type: "rectangle", x: -600, y: 1320, width: 260, height: 70, label: "TODO: load test" },
      ],
    });
    api.updateScene({ appState: { selectedElementIds: {} } });
    api.currentSlide = null;
  },
  // a single diagram on no slide, two boxes selected
  arch: async ({ ctx, session, apis }) => {
    session.tabs[0].filePath = "/Users/you/Drawings/ingest.excalidraw";
    await handleMcpRequest(ctx, "draw_diagram", {
      nodes: [
        { id: "src", label: "Kafka" },
        { id: "ing", label: "Ingest service" },
        { id: "wh", label: "Warehouse", kind: "data" },
        { id: "dash", label: "Dashboards" },
      ],
      edges: [
        { from: "src", to: "ing" },
        { from: "ing", to: "wh" },
      ],
    });
    const api = apis.get("tab-1");
    const pick = (label) => {
      const t = api.getSceneElements().find((e) => e.type === "text" && e.text === label);
      return t.containerId;
    };
    api.updateScene({
      appState: { selectedElementIds: { [pick("Warehouse")]: true, [pick("Dashboards")]: true } },
    });
  },
  // a slide holding a table of accounts
  table: async ({ ctx, session }) => {
    session.tabs[0].filePath = "/Users/you/Drawings/accounts.excalidraw";
    await handleMcpRequest(ctx, "add_elements", {
      elements: [
        {
          id: "s",
          type: "frame",
          x: 0,
          y: 0,
          width: 900,
          height: 500,
          label: "Accounts under review",
        },
      ],
    });
    await handleMcpRequest(ctx, "insert_table", {
      frameId: "s",
      title: "Accounts under review",
      columns: [
        { name: "Account", type: "code" },
        { name: "Owner" },
        { name: "Plan", type: "badge" },
        { name: "Status", type: "badge" },
        { name: "Seats", type: "number" },
      ],
      rows: [
        ["u-104", "Priya Raman", "Pro", "active", 12],
        ["u-221", "Tom Okafor", "Free", "active", 1],
        ["u-305", "Lena Fischer", "Pro", "active", 40],
        ["u-377", "Diego Santos", "Team", "suspended", 8],
      ],
    });
  },
  // a recording on the canvas, paused by the user
  video: async ({ ctx, session, apis }) => {
    session.tabs[0].filePath = "/Users/you/Drawings/review.excalidraw";
    const v = await handleMcpRequest(ctx, "insert_video", {
      path: "/Users/you/rec/checkout-v2.mp4",
      description: "Checkout flow after the fix",
      x: 0,
      y: 0,
    });
    apis.get("tab-1").updateScene({ appState: { selectedElementIds: { [v.id]: true } } });
  },
};

const serve = async (index) => {
  const sock = path.join(DIR, `app-${index}.sock`);
  fs.rmSync(sock, { force: true });
  let app = makeApp();
  let log = [];
  const handle = async ({ method, params = {} }) => {
    if (method === "__seed") {
      app = makeApp();
      log = [];
      await SCENARIOS[params.scenario](app);
      return { ok: true };
    }
    if (method === "__state") {
      const out = {};
      for (const tab of app.session.tabs) {
        out[tab.id] = {
          filePath: tab.filePath,
          elements: app.apis
            .get(tab.id)
            .getSceneElements()
            .map((e) => ({
              id: e.id,
              type: e.type,
              frameId: e.frameId,
              text: e.text,
              name: e.name,
              kind: e.customData && Object.keys(e.customData),
              bg: e.backgroundColor,
              stroke: e.strokeColor,
            })),
        };
      }
      return { tabs: out, log };
    }
    log.push(method);
    const { ctx } = app;
    if (method === "list_tabs") {
      const { tabs } = await handleMcpRequest(ctx, "list_tabs", {});
      return { tabs: tabs.map((t) => ({ ...t, window: 1, focusedWindow: true })) };
    }
    let forwarded = params;
    if (method === "save_as") {
      const { fileName, ...rest } = params;
      forwarded = {
        ...rest,
        filePath: `/Users/you/Drawings/${String(fileName).replace(/\.excalidraw$/, "")}.excalidraw`,
      };
    }
    const result = await handleMcpRequest(ctx, method, forwarded);
    if (method === "view_video_frames") {
      const { times, ...rest } = result;
      delete rest.video;
      const frames = [];
      for (const seconds of times) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#f4f4f4"/><text x="20" y="40" font-size="22" font-family="sans-serif">Checkout — step 2 of 3 (t=${seconds}s)</text><rect x="20" y="70" width="600" height="50" fill="${seconds >= 12 ? "#ffd6d6" : "#fff"}" stroke="#c00"/><text x="30" y="102" font-size="20" font-family="sans-serif" fill="#900">${seconds >= 12 ? "Error: card declined — but total shows $0.00" : "Card number  4242 4242 4242 4242"}</text><rect x="20" y="280" width="160" height="50" fill="#1971c2"/><text x="55" y="312" font-size="20" fill="#fff" font-family="sans-serif">Pay now</text></svg>`;
        frames.push({
          seconds,
          data: await rasterise({ svg, width: 640, height: 360, type: "jpeg" }),
        });
      }
      return { ...rest, length: 41.5, pixels: { width: 1920, height: 1080 }, frames };
    }
    if (method === "export_image") {
      const { data, drawingPath, format, ...rest } = result;
      const out = (drawingPath ?? "/Users/you/Drawings/Untitled.excalidraw").replace(
        /\.excalidraw$/,
        `.${format}`,
      );
      return {
        ...rest,
        path: out,
        ...(params.includeImage && format === "png" && { image: data }),
      };
    }
    return result;
  };
  await new Promise((resolve) =>
    net
      .createServer((c) => {
        let buf = "";
        c.setEncoding("utf8");
        c.on("data", async (chunk) => {
          buf += chunk;
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            let req;
            try {
              req = JSON.parse(line);
            } catch {
              continue;
            }
            try {
              const result = await handle(req);
              c.write(`${JSON.stringify({ id: req.id, result })}\n`);
            } catch (err) {
              c.write(
                `${JSON.stringify({ id: req.id, error: { message: err?.message ?? String(err) } })}\n`,
              );
            }
          }
        });
        c.on("error", () => {});
      })
      .listen(sock, resolve),
  );
};

it(
  "serves until told to stop",
  async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < COUNT; i += 1) await serve(i);
    fs.writeFileSync(path.join(DIR, "READY"), "");
    while (!fs.existsSync(path.join(DIR, "STOP"))) await new Promise((r) => setTimeout(r, 500));
  },
  24 * 3600 * 1000,
);
