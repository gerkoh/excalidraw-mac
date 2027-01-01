import { describe, expect, it } from "vitest";
import { flagsOf, report, requestsOf } from "./sessions.mjs";

const app = (tool) => `mcp__excalidraw-mac__${tool}`;
let clock = 0;
const at = () => new Date(Date.UTC(2027, 0, 1, 0, 0, (clock += 1))).toISOString();
const asks = (text) => ({
  type: "user",
  timestamp: at(),
  cwd: "/w/kube",
  message: { content: text },
});
const calls = (turn, ...uses) => ({
  type: "assistant",
  timestamp: at(),
  message: {
    id: turn,
    usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 },
    content: uses.map(([id, name, input]) => ({ type: "tool_use", id, name, input })),
  },
});
const replies = (id, content, is_error) => ({
  type: "user",
  timestamp: at(),
  toolUseResult: {},
  message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] },
});

describe("requestsOf", () => {
  it("gives each request that used the app its calls, turns, tokens and reply sizes", () => {
    const rows = [
      asks("what is a pod"),
      calls("m0", ["t0", "Bash", { command: "ls" }]),
      replies("t0", "files"),
      asks("draw the cluster"),
      calls("m1", ["t1", app("list_tabs"), {}], ["t2", app("draw_diagram"), { title: "Cluster" }]),
      // the same reply written twice to the transcript is one turn and one call
      calls("m1", ["t2", app("draw_diagram"), { title: "Cluster" }]),
      replies("t1", '{"tabs":[]}'),
      replies("t2", [{ type: "image" }, { type: "text", text: '{"slide":"slide-1"}' }]),
      {
        type: "user",
        isMeta: true,
        timestamp: at(),
        message: { content: "a note by the harness" },
      },
      asks("<local-command-stdout>Reconnected</local-command-stdout>"),
      calls("m2", ["t3", app("fit_view"), { ids: ["slide-1"] }], ["t4", "Read", {}]),
      replies("t3", "no such id", true),
      { ...calls("m3", ["t5", app("fit_view"), {}]), isSidechain: true },
    ];
    const [request, ...others] = requestsOf(rows);
    expect(others).toEqual([]);
    expect(request).toMatchObject({
      ask: "draw the cluster",
      index: 1,
      cwd: "/w/kube",
      turns: 2,
      tokensRead: 200,
      tokensWritten: 10,
      chain: "list_tabs → draw_diagram → fit_view",
      chars: 11 + 19 + 10,
      flags: ["error"],
    });
    expect(request.calls.map((call) => [call.tool, call.pictures, call.error])).toEqual([
      ["list_tabs", 0, false],
      ["draw_diagram", 1, false],
      ["fit_view", 0, true],
    ]);
    expect(request.seconds).toBeGreaterThan(0);
  });
});

describe("flagsOf", () => {
  const made = (...list) => list.map(([tool, input = {}, error]) => ({ tool, input, error }));
  it.each([
    ["a read, a change and a show", [["read_drawing_json"], ["draw_diagram"], ["fit_view"]], []],
    ["a read after a change", [["add_elements"], ["read_drawing_json"]], ["reread"]],
    ["a search after a change", [["add_elements"], ["read_drawing_json", { find: "x" }]], []],
    [
      "two reads before any change",
      [["read_drawing_json"], ["read_drawing_json", { ids: ["a"] }]],
      [],
    ],
    ["a picture after a change", [["insert_table"], ["view_drawing_image"]], ["picture"]],
    ["a picture before any change", [["view_drawing_image"], ["insert_table"]], []],
    ["drawn, then drawn again", [["draw_diagram"], ["draw_diagram", { replace: "s" }]], ["redraw"]],
    ["a slide of the deck redrawn", [["draw_diagram", { replace: "s" }]], []],
    ["the same call twice", [["list_tabs"], ["list_tabs"]], ["repeat"]],
    [
      "the same tool with other words",
      [
        ["insert_table", { title: "a" }],
        ["insert_table", { title: "b" }],
      ],
      [],
    ],
    ["arranged twice", [["arrange_slides", { order: ["a"] }], ["arrange_slides"]], ["repeat"]],
    [
      "a height set by hand",
      [["update_elements", { updates: [{ id: "s", height: 9 }] }]],
      ["by-hand"],
    ],
    ["a colour set", [["update_elements", { updates: [{ id: "s", backgroundColor: "red" }] }]], []],
    [
      "the order spelled out after sectioning",
      [["update_slides"], ["arrange_slides", { order: ["a"] }]],
      ["order-by-hand"],
    ],
    ["an order without sectioning", [["arrange_slides", { order: ["a"] }]], []],
    ["tabs listed, then read", [["list_tabs"], ["read_drawing_json"]], ["lookup"]],
    ["a failed call", [["open_file", {}, true]], ["error"]],
  ])("%s", (_, list, flags) => {
    expect(flagsOf(made(...list))).toEqual(flags);
  });
});

describe("report", () => {
  it("names the requests behind each detour, and is the same for the same sessions", () => {
    const rows = [
      asks("section the deck"),
      calls("m1", ["a", app("update_slides"), {}]),
      calls("m2", ["b", app("arrange_slides"), { order: ["x"] }]),
      asks("add a table | with a bar"),
      calls("m3", ["c", app("insert_table"), {}]),
    ];
    const requests = requestsOf(rows).map((request) => ({
      ...request,
      id: `s:${request.index}`,
      project: "kube",
    }));
    const text = report(requests, { since: Date.UTC(2027, 0, 1) });
    expect(text).toContain("2 requests, 3 calls (1.5 a request), 3 turns");
    expect(text).toMatch(/\| order-by-hand \| s:0 \|/);
    expect(text).not.toMatch(/\| reread \|/);
    expect(text).toContain("add a table \\| with a bar");
    expect(report(requests, { since: Date.UTC(2027, 0, 1) })).toBe(text);
    expect(report([], { since: 0 })).toContain("No request used the app.");
  });
});
