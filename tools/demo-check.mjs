#!/usr/bin/env node
/**
 * Side-by-side parity check: modular site/ vs legacy/story-world-v28.html
 * Usage: node tools/demo-check.mjs [--base http://127.0.0.1:8765] [--headed]
 */
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const MEDIA =
  process.env.DEMO_CHECK_MEDIA ||
  "/cursor/stores/bc-66c97dee-f06e-5307-b55d-f41e0581041e/media";

const args = process.argv.slice(2);
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "http://127.0.0.1:8765";
const headed = args.includes("--headed");

const URLS = {
  site: `${base}/site/`,
  legacy: `${base}/legacy/story-world-v28.html`,
};

async function waitMap(page) {
  await page.waitForSelector("html.worldon", { timeout: 30000 });
  await page.waitForSelector("#world .stage.map", { timeout: 15000 });
  await page.waitForTimeout(600);
}

async function pickBuddyIfNeeded(page) {
  const pick = page.locator("#glayer .mcard").first();
  if (await pick.isVisible({ timeout: 3000 }).catch(() => false)) {
    await pick.click();
    const go = page.locator('#glayer [data-gact="go"]');
    await go.waitFor({ state: "visible", timeout: 5000 });
    await go.click();
    await page.waitForTimeout(500);
  }
}

async function snapshot(page, label) {
  return page.evaluate(() => {
    const world = document.getElementById("world");
    const pins = [...document.querySelectorAll("#world [data-wgo]")].map((el) => ({
      k: el.dataset.wgo,
      cls: el.className,
      left: el.style.left,
      top: el.style.top,
      disabled: el.matches("button:disabled"),
    }));
    const gprog = document.querySelector("#world .gprog");
    const gnext = document.querySelector("#world .gnext");
    const gpgoal = document.querySelector("#world .gpgoal");
    const tutlock = document.getElementById("world")?.classList.contains("tutlock");
    const br4 = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith("br4_")) {
        try {
          br4[k] = JSON.parse(localStorage.getItem(k));
        } catch {
          br4[k] = localStorage.getItem(k);
        }
      }
    }
    const nextPin = document.querySelector("#world .pin.next");
    const gameCss = [...document.styleSheets].some((s) => String(s.href || "").includes("game.css"));
    return {
      pins,
      hasGprog: !!gprog,
      gprogGrid: gprog ? getComputedStyle(gprog).gridTemplateColumns : null,
      gpgoalRect: gpgoal
        ? (() => {
            const r = gpgoal.getBoundingClientRect();
            const p = gprog.getBoundingClientRect();
            return {
              x: Math.round(r.x),
              y: Math.round(r.y),
              inRightThird: r.left > p.left + (p.width * 2) / 3,
            };
          })()
        : null,
      gnextText: gnext?.textContent?.trim().slice(0, 120) || null,
      tutlock,
      nextPin: nextPin ? { k: nextPin.dataset.wgo, cls: nextPin.className } : null,
      gameCssLinked: gameCss,
      br4,
      consoleErrors: window.__demoErrors || [],
    };
  });
}

async function runScenario(page, url, name, seed) {
  if (seed) {
    await page.addInitScript((s) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
    }, seed);
  } else {
    await page.addInitScript(() => localStorage.clear());
  }
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    window.__demoErrors = [];
  });

  page.on("pageerror", (e) => {
    page.evaluate((msg) => window.__demoErrors?.push(msg), String(e.message)).catch(() => {});
  });
  page.on("console", (msg) => {
    if (msg.type() === "error")
      page.evaluate((m) => window.__demoErrors?.push(m), msg.text()).catch(() => {});
  });

  await waitMap(page);
  await pickBuddyIfNeeded(page);
  await waitMap(page);
  const snap = await snapshot(page, name);
  const shotPath = join(MEDIA, `pr2-${name}-map-${seed ? "round1-done" : "round0"}.png`);
  mkdirSync(MEDIA, { recursive: true });
  await page.screenshot({ path: shotPath, fullPage: false });
  return { snap, shotPath };
}

function diffSnapshots(a, b, label) {
  const diffs = [];
  if (a.hasGprog !== b.hasGprog) diffs.push(`hasGprog site=${a.hasGprog} legacy=${b.hasGprog}`);
  if (a.nextPin?.k !== b.nextPin?.k)
    diffs.push(`nextPin key site=${a.nextPin?.k} legacy=${b.nextPin?.k}`);
  if ((a.nextPin?.cls || "") !== (b.nextPin?.cls || ""))
    diffs.push(`nextPin class site=${a.nextPin?.cls} legacy=${b.nextPin?.cls}`);
  if (a.tutlock !== b.tutlock) diffs.push(`tutlock site=${a.tutlock} legacy=${b.tutlock}`);
  // legacy inlines CSS; site links game.css — not a parity signal
  for (const pin of ["newsroom", "paris"]) {
    const ps = a.pins.find((p) => p.k === pin);
    const pl = b.pins.find((p) => p.k === pin);
    if ((ps?.cls || "") !== (pl?.cls || ""))
      diffs.push(`pin ${pin} class site=${ps?.cls} legacy=${pl?.cls}`);
  }
  const wgA = a.br4["br4_game"];
  const wgB = b.br4["br4_game"];
  if (JSON.stringify(wgA?.tut) !== JSON.stringify(wgB?.tut))
    diffs.push(`WG.tut site=${wgA?.tut} legacy=${wgB?.tut}`);
  const wsA = a.br4["br4_world"];
  const wsB = b.br4["br4_world"];
  if (JSON.stringify(wsA?.clear) !== JSON.stringify(wsB?.clear))
    diffs.push(`WS.clear mismatch`);
  if (label) diffs.unshift(`[${label}]`);
  return diffs;
}

const round1Seed = {
  br4_world: {
    talk: {},
    clear: { newsroom: 1 },
    seen: 1,
    intro: { newsroom: 1 },
    tut: 1,
  },
  br4_game: {
    mascot: "inky",
    mname: "Inky",
    stars: 12,
    tut: 9,
    snd: 1,
    asks: {},
    objs: {},
    sec: {},
    seenItems: {},
    stage: 0,
    boss: {},
    mystery: 0,
    award: 0,
  },
};

async function main() {
  const browser = await chromium.launch({ headless: !headed });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageA = await ctx.newPage();
  const pageB = await ctx.newPage();

  const results = { pass: true, scenarios: [], diffs: [] };

  for (const [label, seed] of [
    ["round0-fresh", null],
    ["round1-newsroom-done", round1Seed],
  ]) {
    const site = await runScenario(pageA, URLS.site, "site", seed);
    const legacy = await runScenario(pageB, URLS.legacy, "legacy", seed);
    const diffs = diffSnapshots(site.snap, legacy.snap, label).filter(
      (d) => !d.startsWith("[")
    );
    if (diffs.length) results.pass = false;
    results.scenarios.push({
      label,
      site: { ...site.snap, shot: site.shotPath },
      legacy: { ...legacy.snap, shot: legacy.shotPath },
      diffs,
    });
    results.diffs.push(...diffs);
  }

  const reportPath = join(ROOT, "tools", "demo-check-last.json");
  writeFileSync(reportPath, JSON.stringify(results, null, 2));

  console.log(results.pass ? "PASS" : "FAIL");
  for (const s of results.scenarios) {
    console.log(`\n== ${s.label} ==`);
    console.log("site next:", s.site.nextPin, "legacy next:", s.legacy.nextPin);
    console.log("site gprog:", s.site.hasGprog, "gpgoal right:", s.site.gpgoalRect);
    if (s.diffs.length) console.log("diffs:", s.diffs.join("; "));
    console.log("shots:", s.site.shot, s.legacy.shot);
  }
  await browser.close();
  process.exit(results.pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});