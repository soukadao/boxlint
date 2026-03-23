import { cli } from "gunshi";
import { chromium, firefox, webkit } from "playwright";
import pkg from "../package.json" with { type: "json" };

const browsers = { chromium, firefox, webkit } as const;
type BrowserType = keyof typeof browsers;

interface Spacing {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface PageElement {
  tag: string;
  id: string;
  classes: string[];
  location: { x: number; y: number };
  size: { width: number; height: number };
  margin: Spacing;
  padding: Spacing;
  depth: number;
  parent_index: number | null;
}

type ElementSummary = Pick<PageElement, "tag" | "id" | "classes" | "location" | "size">;

interface Diagnostic {
  type: "overflow" | "alignment";
  severity: "warning" | "error";
  element_index: number;
  element: ElementSummary;
  message: string;
}

const SEVERITY_COLORS: Record<Diagnostic["severity"], string> = {
  error: "red",
  warning: "yellow",
};

interface AnalysisOutput {
  viewport: { width: number; height: number };
  elements: PageElement[];
  diagnostics?: Diagnostic[];
}

function label(el: PageElement, index: number): string {
  const name = el.id ? `${el.tag}#${el.id}` : el.tag;
  return `[${index}] <${name}>`;
}

function isZeroSize(el: PageElement): boolean {
  return el.size.width === 0 && el.size.height === 0;
}

function elementSummary(el: PageElement): ElementSummary {
  return { tag: el.tag, id: el.id, classes: el.classes, location: el.location, size: el.size };
}

function checkOverflow(elements: PageElement[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (let i = 0; i < elements.length; i++) {
    const child = elements[i];
    if (child.parent_index === null) continue;
    if (isZeroSize(child)) continue;

    const parent = elements[child.parent_index];
    if (isZeroSize(parent)) continue;

    const childRight = child.location.x + child.size.width;
    const childBottom = child.location.y + child.size.height;
    const parentRight = parent.location.x + parent.size.width;
    const parentBottom = parent.location.y + parent.size.height;

    const overflows: string[] = [];
    if (child.location.x < parent.location.x)
      overflows.push(`left by ${parent.location.x - child.location.x}px`);
    if (childRight > parentRight)
      overflows.push(`right by ${childRight - parentRight}px`);
    if (child.location.y < parent.location.y)
      overflows.push(`top by ${parent.location.y - child.location.y}px`);
    if (childBottom > parentBottom)
      overflows.push(`bottom by ${childBottom - parentBottom}px`);

    if (overflows.length > 0) {
      diagnostics.push({
        type: "overflow",
        severity: "error",
        element_index: i,
        element: elementSummary(child),
        message: `${label(child, i)} overflows parent ${label(parent, child.parent_index)} (${overflows.join(", ")})`,
      });
    }
  }

  return diagnostics;
}

function checkAlignment(elements: PageElement[], threshold: number): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  // 同じparentを持つ兄弟をグループ化
  const siblingGroups = new Map<number, number[]>();
  for (let i = 0; i < elements.length; i++) {
    if (elements[i].parent_index === null) continue;
    if (isZeroSize(elements[i])) continue;
    const pi = elements[i].parent_index!;
    if (!siblingGroups.has(pi)) siblingGroups.set(pi, []);
    siblingGroups.get(pi)!.push(i);
  }

  for (const [, siblings] of siblingGroups) {
    if (siblings.length < 2) continue;

    const edges: Record<string, { index: number; value: number }[]> = {
      left: [], right: [], top: [], bottom: [],
    };
    for (const i of siblings) {
      const el = elements[i];
      edges.left.push({ index: i, value: el.location.x });
      edges.right.push({ index: i, value: el.location.x + el.size.width });
      edges.top.push({ index: i, value: el.location.y });
      edges.bottom.push({ index: i, value: el.location.y + el.size.height });
    }

    for (const [edgeName, values] of Object.entries(edges)) {
      // 値を頻度でグループ化（threshold以内は同じグループ）
      const groups: { center: number; members: typeof values }[] = [];
      for (const v of values) {
        const existing = groups.find((g) => Math.abs(g.center - v.value) <= threshold);
        if (existing) {
          existing.members.push(v);
        } else {
          groups.push({ center: v.value, members: [v] });
        }
      }

      // 最大グループ（多数派）を基準に、外れた要素を検出
      if (groups.length < 2) continue;
      const majority = groups.reduce((a, b) => (a.members.length >= b.members.length ? a : b));
      if (majority.members.length < 2) continue;

      for (const group of groups) {
        if (group === majority) continue;
        for (const outlier of group.members) {
          const diff = Math.abs(outlier.value - majority.center);
          if (diff === 0) continue;
          diagnostics.push({
            type: "alignment",
            severity: "warning",
            element_index: outlier.index,
            element: elementSummary(elements[outlier.index]),
            message: `${label(elements[outlier.index], outlier.index)} ${edgeName} edge (${outlier.value}px) is ${diff}px off from ${majority.members.length} siblings (${majority.center}px)`,
          });
        }
      }
    }
  }

  return diagnostics;
}

const command = {
  name: pkg.name,
  description: pkg.description,
  args: {
    url: {
      type: "positional" as const,
      description: "URL to analyze",
    },
    viewport: {
      type: "string",
      short: "V",
      description: 'Viewport size "width,height" (default: maximized)',
    },
    filter: {
      type: "string",
      short: "f",
      description:
        "Filter elements (e.g. tag=div, id=main, classes=container, depth=1)",
    },
    check: {
      type: "boolean",
      short: "c",
      description: "Run diagnostics (overflow and alignment checks)",
      default: false,
    },
    visual: {
      type: "boolean",
      description: "Open browser and highlight diagnostic elements with outlines",
      default: false,
    },
    threshold: {
      type: "number",
      short: "t",
      description: "Alignment threshold in px (default: 2)",
      default: 2,
    },
    browser: {
      type: "string",
      short: "b",
      description: 'Browser engine: chromium, firefox, webkit (default: chromium)',
      default: "chromium",
    },
  },
  run: async (ctx: {
    values: {
      url: string;
      viewport?: string;
      filter?: string;
      check: boolean;
      visual: boolean;
      threshold: number;
      browser: string;
    };
  }) => {
    const { url, viewport: viewportStr, filter, check, visual, threshold, browser: browserName } = ctx.values;

    if (!url) {
      console.error("Error: URL is required");
      process.exit(1);
    }

    let viewport: { width: number; height: number } | null = null;
    if (viewportStr) {
      const parts = viewportStr.split(",");
      const w = Number(parts[0]);
      const h = Number(parts[1]);
      if (parts.length !== 2 || !Number.isFinite(w) || !Number.isFinite(h)) {
        console.error('Error: --viewport must be "width,height" (e.g. 1280,720)');
        process.exit(1);
      }
      viewport = { width: w, height: h };
    }

    if (threshold <= 0) {
      console.error("Error: --threshold must be a positive number");
      process.exit(1);
    }

    if (filter) {
      const eqIdx = filter.indexOf("=");
      if (eqIdx === -1) {
        console.error('Error: --filter must be "key=value"');
        process.exit(1);
      }
      const filterKey = filter.slice(0, eqIdx);
      const validKeys = ["tag", "id", "classes", "depth"];
      if (!validKeys.includes(filterKey)) {
        console.error(`Warning: unknown filter key "${filterKey}" (valid: ${validKeys.join(", ")})`);
      }
    }

    if (!(browserName in browsers)) {
      console.error(`Error: --browser must be one of: chromium, firefox, webkit`);
      process.exit(1);
    }
    const engine = browsers[browserName as BrowserType];
    const launchArgs = !viewport && browserName === "chromium" ? ["--start-maximized"] : [];
    const browser = await engine.launch({ headless: !visual, args: launchArgs });
    try {
      const page = await browser.newPage({ viewport });

      await page.goto(url, { waitUntil: "load" });

      const elements = await page.evaluate<PageElement[]>(`(() => {
        var stampIdx = ${visual};
        var results = [];
        var parseSpacing = function(style, prop) {
          return {
            top: parseFloat(style[prop + "Top"]) || 0,
            right: parseFloat(style[prop + "Right"]) || 0,
            bottom: parseFloat(style[prop + "Bottom"]) || 0,
            left: parseFloat(style[prop + "Left"]) || 0,
          };
        };
        var traverse = function(node, depth, parentIndex) {
          var index = results.length;
          var rect = node.getBoundingClientRect();
          var style = getComputedStyle(node);
          if (stampIdx) node.setAttribute("data-w-idx", String(index));
          results.push({
            tag: node.tagName.toLowerCase(),
            id: node.id || "",
            classes: Array.from(node.classList),
            location: { x: Math.round(rect.x), y: Math.round(rect.y) },
            size: { width: Math.round(rect.width), height: Math.round(rect.height) },
            margin: parseSpacing(style, "margin"),
            padding: parseSpacing(style, "padding"),
            depth: depth,
            parent_index: parentIndex,
          });
          for (var j = 0; j < node.children.length; j++) {
            traverse(node.children[j], depth + 1, index);
          }
        };
        var body = document.body;
        if (body) {
          for (var i = 0; i < body.children.length; i++) {
            traverse(body.children[i], 0, null);
          }
        }
        return results;
      })()`);

      let filtered = elements;
      if (filter) {
        const idx = filter.indexOf("=");
        const key = filter.slice(0, idx);
        const value = filter.slice(idx + 1);
        filtered = elements.filter((el) => {
          switch (key) {
            case "tag":
              return el.tag === value;
            case "id":
              return el.id === value;
            case "classes":
              return el.classes.includes(value);
            case "depth":
              return el.depth === Number(value);
            default:
              return true;
          }
        });
      }

      const actualViewport = page.viewportSize()
        ?? await page.evaluate<{ width: number; height: number }>(`({ width: window.innerWidth, height: window.innerHeight })`);
      const output: AnalysisOutput = {
        viewport: actualViewport,
        elements: filtered,
      };

      if (check || visual) {
        output.diagnostics = [
          ...checkOverflow(elements),
          ...checkAlignment(elements, threshold),
        ];
      }

      if (visual && output.diagnostics && output.diagnostics.length > 0) {
        const highlights = output.diagnostics.map((d) => ({
          idx: d.element_index,
          color: SEVERITY_COLORS[d.severity],
          message: d.message,
        }));

        await page.evaluate(`(() => {
          var highlights = ${JSON.stringify(highlights)};
          for (var i = 0; i < highlights.length; i++) {
            var h = highlights[i];
            var el = document.querySelector('[data-w-idx="' + h.idx + '"]');
            if (!el) continue;
            el.style.outline = "2px solid " + h.color;
            el.title = h.message;
          }
        })()`);

        console.log(JSON.stringify(output, null, 2));
        console.error(
          `\nVisual mode: ${output.diagnostics.length} issues highlighted. Close the browser to exit.`
        );
        await page.waitForEvent("close").catch(() => {});
      } else {
        await page.close();
        console.log(JSON.stringify(output, null, 2));
      }
    } finally {
      await browser.close();
    }
  },
};

await cli(process.argv.slice(2), command, {
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
});
