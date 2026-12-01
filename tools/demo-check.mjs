#!/usr/bin/env node
/**
 * Parity: site/ vs legacy/story-world-v28.html
 * Usage: node tools/demo-check.mjs [--base URL] [--headed] [--quick]
 */
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const MEDIA =
  process.env.DEMO_CHECK_MEDIA || "/cursor/stores/self/media";

const args = process.argv.slice(2);
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "http://127.0.0.1:8765";
const headed = args.includes("--headed");
const quickOnly = args.includes("--quick");

const URLS = {
  site: `${base}/site/`,
  legacy: `${base}/legacy/story-world-v28.html`,
};

/** Keys we expect to match after the same scripted journey */
const BR4_WATCH = ["br4_world", "br4_game", "br4_act", "br4_mem", "br4_marks"];

function stripVolatile(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripVolatile);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "t" || k === "readStart" || k === "nexts" || k === "lastBoss" || k === "stars")
      continue;
    if (k === "img" && typeof v === "string" && v.startsWith("data:")) {
      out[k] = "<data-url>";
      continue;
    }
    out[k] = stripVolatile(v);
  }
  return out;
}

async function readBr4(page) {
  return page.evaluate(() => {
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
    return br4;
  });
}

function diffBr4(a, b) {
  const diffs = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!BR4_WATCH.includes(k) && k.startsWith("br4_")) continue;
    if (!k.startsWith("br4_")) continue;
    const sa = JSON.stringify(stripVolatile(a[k]));
    const sb = JSON.stringify(stripVolatile(b[k]));
    if (sa !== sb) diffs.push(`${k}: site=${sa?.slice(0, 80)} legacy=${sb?.slice(0, 80)}`);
  }
  return diffs;
}

async function waitMap(page) {
  await page.waitForSelector("html.worldon", { timeout: 30000 });
  await page.waitForSelector("#world .stage.map", { timeout: 15000 });
  await page.waitForTimeout(400);
}

async function closeTopModals(page) {
  for (const sel of [
    '#glayer [data-gact="close"]',
    "#wmodal [data-wmclose]",
    "#wmodal .dbtn.go",
    '#overlay [data-close]',
    "#glayer .dbtn.go",
  ]) {
    const el = page.locator(sel).first();
    if (await el.isVisible({ timeout: 400 }).catch(() => false)) {
      await el.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(250);
    }
  }
  await page.evaluate(() => {
    const wm = document.getElementById("wmodal");
    if (wm && !wm.hidden) wm.hidden = true;
  });
}

async function jsClick(page, sel) {
  await page.evaluate((s) => document.querySelector(s)?.click(), sel);
}

async function ensureBuddy(page) {
  const pick = page.locator("#glayer .mcard").first();
  if (await pick.isVisible({ timeout: 800 }).catch(() => false)) {
    await pick.click();
    await page.locator('#glayer [data-gact="go"]').click();
    await page.waitForTimeout(450);
  }
  await closeTopModals(page);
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

async function skipTraining(page) {
  await page.evaluate(() => {
    const g = {
      mascot: "inky",
      mname: "Inky",
      tut: 9,
      snd: 0,
      stars: 0,
      asks: {},
      objs: {},
      sec: {},
      seenItems: {},
      stage: 0,
      boss: {},
    };
    localStorage.setItem("br4_game", JSON.stringify(g));
    const w = {
      seen: 1,
      talk: {},
      clear: {},
      intro: { newsroom: 1 },
      tut: 9,
    };
    localStorage.setItem("br4_world", JSON.stringify(w));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitMap(page);
}

async function installFreshStorageOnce(page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("br4_demo_check_clear")) return;
    sessionStorage.setItem("br4_demo_check_clear", "1");
    localStorage.clear();
  });
}

async function clickReadEntry(page) {
  await page.evaluate(() => {
    const el =
      document.querySelector("#wdlg [data-wread]") ||
      document.querySelector(".stage .tutok[data-wread]") ||
      document.querySelector(".stage [data-wread]");
    el?.click();
  });
}

async function advanceDialogue(page, max = 30, { stopAtAct = false } = {}) {
  for (let i = 0; i < max; i++) {
    await closeTopModals(page);
    if (await page.locator("#wdlg [data-act]").isVisible({ timeout: 200 }).catch(() => false))
      return stopAtAct ? "act" : true;
    if (await page.locator("#wdlg [data-wread]").isVisible({ timeout: 200 }).catch(() => false))
      return true;
    if (await page.locator("#wdlg [data-wnext]").first().isVisible({ timeout: 200 }).catch(() => false)) {
      await jsClick(page, "#wdlg [data-wnext]");
      await page.waitForTimeout(180);
      continue;
    }
    if (await page.locator("#wdlg [data-wask]").first().isVisible({ timeout: 200 }).catch(() => false)) {
      await jsClick(page, "#wdlg [data-wask]");
      await page.waitForTimeout(180);
      continue;
    }
    break;
  }
  return false;
}

async function dismissBoss(page) {
  for (let i = 0; i < 5; i++) {
    if (!(await page.locator("#glayer .bopt").first().isVisible({ timeout: 500 }).catch(() => false)))
      break;
    await page.locator("#glayer .bopt").first().click();
    await page.waitForTimeout(300);
    const fin = page.locator('#glayer [data-gact="fin"], #glayer [data-gact="collect"]').first();
    if (await fin.isVisible({ timeout: 2000 }).catch(() => false)) {
      await fin.click();
      await page.waitForTimeout(400);
    }
  }
}

async function dismissSettle(page) {
  const collect = page.locator('#glayer [data-gact="collect"], #glayer [data-gact="close"]').first();
  if (await collect.isVisible({ timeout: 4000 }).catch(() => false)) {
    await collect.click();
    await page.waitForTimeout(500);
  }
  await closeTopModals(page);
}

async function dragActToViewBox(page, drIndex, vbX, vbY) {
  const svg = page.locator("#actlayer .actstage svg");
  const box = await svg.boundingBox();
  if (!box) return;
  const tpos = { x: (vbX / 800) * box.width, y: (vbY / 450) * box.height };
  const dr = page.locator("#actlayer .dr").nth(drIndex);
  if ((await dr.count()) <= drIndex) return;
  await dr.dragTo(svg, { targetPosition: tpos, force: true });
  await page.waitForTimeout(900);
}

async function clickActAx(page, ax, timeout = 12000) {
  const sel = `#actlayer [data-ax="${ax}"]`;
  await page.waitForFunction(
    (s) => {
      const b = document.querySelector(s);
      return b && !b.hidden && b.offsetParent !== null;
    },
    sel,
    { timeout }
  );
  await jsClick(page, sel);
  await page.waitForTimeout(350);
}

async function completeToppleAct(page) {
  await page.waitForSelector("#actlayer:not([hidden])", { timeout: 8000 });
  for (let i = 0; i < 3; i++) await dragActToViewBox(page, 0, 500, 400);
  await clickActAx(page, "next");
  await dragActToViewBox(page, 0, 420, 400);
  await page.waitForTimeout(2600);
  await dragActToViewBox(page, 0, 395, 400);
  await page.waitForTimeout(1200);
  await clickActAx(page, "next");
  await clickActAx(page, "finish");
}

async function toggleLenses(page) {
  await closeTopModals(page);
  for (const L of ["p", "g", "s"]) {
  const sel = `[data-layer="${L}"]`;
    if (await page.locator(sel).isVisible({ timeout: 1000 }).catch(() => false)) {
      await jsClick(page, sel);
      await page.waitForTimeout(200);
      await jsClick(page, sel);
      await page.waitForTimeout(150);
    }
  }
  if (await page.locator("#pageBtn").isVisible({ timeout: 1000 }).catch(() => false)) {
    await jsClick(page, "#pageBtn");
    await page.waitForTimeout(200);
    await jsClick(page, "#pageBtn");
    await page.waitForTimeout(150);
  }
}

async function runFullJourney(page, url, name) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => (window.__demoErrors = []));

  page.on("pageerror", (e) =>
    page.evaluate((m) => window.__demoErrors?.push(m), String(e.message)).catch(() => {})
  );

  await waitMap(page);
  await pickBuddyIfNeeded(page);
  await skipTraining(page);
  await closeTopModals(page);
  await page.waitForFunction(
    () => {
      const g = document.getElementById("glayer");
      return !g || g.hidden || !g.querySelector(".gcard, .mcard");
    },
    { timeout: 8000 }
  ).catch(() => {});

  await page.evaluate(() => document.querySelector('[data-wgo="newsroom"]')?.click());
  await page.waitForTimeout(400);
  await closeTopModals(page);

  await page.waitForSelector('[data-wtalk="editor"]', { timeout: 10000 });
  await closeTopModals(page);
  await jsClick(page, '[data-wtalk="editor"]');
  await advanceDialogue(page);

  await page.waitForSelector(".stage [data-wread], #wdlg [data-wread]", {
    timeout: 10000,
  });
  await ensureBuddy(page);
  for (let tryRead = 0; tryRead < 3; tryRead++) {
    await clickReadEntry(page);
    const ok = await page
      .waitForFunction(
        () =>
          document.body.classList.contains("inscene") &&
          !!document.querySelector("#screen .para"),
        { timeout: 8000 }
      )
      .catch(() => null);
    if (ok) break;
    await advanceDialogue(page);
  }
  await page.waitForFunction(
    () =>
      document.body.classList.contains("inscene") &&
      document.getElementById("world")?.hidden === true,
    { timeout: 15000 }
  );

  mkdirSync(MEDIA, { recursive: true });
  const readerShot = join(MEDIA, `pr2-${name}-reader-newsroom.png`);
  await page.screenshot({ path: readerShot, fullPage: false });

  await toggleLenses(page);

  const wordSel = await page
    .evaluate(() => {
      const w = document.querySelector("#screen [data-open], #screen [data-card]");
      return w ? "#screen [data-open], #screen [data-card]" : null;
    })
    .catch(() => null);
  if (wordSel) {
    await jsClick(page, wordSel);
    await page.waitForTimeout(250);
    await closeTopModals(page);
  }

  await page.waitForFunction(
    () => {
      const t = document.querySelector("#next")?.textContent || "";
      return t.includes("Done") || t.includes("collect the clue");
    },
    { timeout: 15000 }
  );
  await jsClick(page, "#next");
  await page.waitForTimeout(400);
  await dismissBoss(page);
  await dismissSettle(page);

  const mapBtn = page.locator("[data-wmap]").first();
  if (await mapBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await mapBtn.click();
    await waitMap(page);
  }

  await page.evaluate(() => document.querySelector('[data-wgo="newsroom"]')?.click());
  await page.waitForTimeout(300);
  await closeTopModals(page);
  await ensureBuddy(page);
  await jsClick(page, '[data-wtalk="editor"]');
  await advanceDialogue(page, 30, { stopAtAct: true });

  await page.waitForSelector('[data-act="topple"]', { timeout: 15000 });
  await ensureBuddy(page);
  await closeTopModals(page);
  await jsClick(page, '[data-act="topple"]');
  await completeToppleAct(page);

  const actShot = join(MEDIA, `pr2-${name}-act-topple.png`);
  await page.screenshot({ path: actShot, fullPage: false });

  const br4BeforeReload = await readBr4(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitMap(page);
  const br4AfterReload = await readBr4(page);
  const reloadDiff = diffBr4(br4BeforeReload, br4AfterReload);

  await jsClick(page, "[data-ghelp]");
  await page.waitForSelector("#glayer:not([hidden])", { timeout: 5000 });
  await jsClick(page, '#glayer [data-gact="erase"]');
  await page.waitForTimeout(250);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }).catch(() => {}),
    jsClick(page, '#glayer [data-gact="erase"]'),
  ]);
  await page.waitForTimeout(400);
  await page
    .waitForFunction(
      () => !localStorage.getItem("br4_world") && !localStorage.getItem("br4_game"),
      { timeout: 12000 }
    )
    .catch(() => {});
  const br4AfterErase = await readBr4(page);
  const eraseOk = await page.evaluate(() => {
    if (localStorage.getItem("br4_game")) return false;
    const raw = localStorage.getItem("br4_world");
    if (!raw) return true;
    try {
      const w = JSON.parse(raw);
      return (
        !Object.keys(w.clear || {}).length &&
        !Object.keys(w.talk || {}).length &&
        (w.tut === 1 || w.tut === 9)
      );
    } catch {
      return false;
    }
  });

  return {
    name,
    readerShot,
    actShot,
    br4BeforeReload,
    br4AfterReload,
    br4AfterErase,
    reloadSelfDiff: reloadDiff,
    eraseOk,
    errors: await page.evaluate(() => window.__demoErrors || []),
  };
}

async function runQuickMap(page, url, name) {
  await page.evaluate(() => {
    sessionStorage.removeItem("br4_demo_check_clear");
    localStorage.clear();
    sessionStorage.setItem("br4_demo_check_clear", "1");
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await waitMap(page);
  await pickBuddyIfNeeded(page);
  await waitMap(page);
  const nextPin = await page.evaluate(() => {
    const p = document.querySelector("#world .pin.next");
    return p ? { k: p.dataset.wgo, cls: p.className } : null;
  });
  return { nextPin, hasGprog: await page.locator(".gprog").isVisible() };
}

async function main() {
  const browser = await chromium.launch({ headless: !headed });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const sitePage = await ctx.newPage();
  const legacyPage = await ctx.newPage();
  await installFreshStorageOnce(sitePage);
  await installFreshStorageOnce(legacyPage);

  const results = { pass: true, phases: [] };

  if (!quickOnly) {
    const siteJ = await runFullJourney(sitePage, URLS.site, "site");
    const legacyJ = await runFullJourney(legacyPage, URLS.legacy, "legacy");
    const br4Diffs = diffBr4(siteJ.br4BeforeReload, legacyJ.br4BeforeReload);
    const passJourney = br4Diffs.length === 0 && siteJ.eraseOk && legacyJ.eraseOk;
    if (!passJourney) results.pass = false;
    results.phases.push({
      phase: "full-journey",
      pass: passJourney,
      br4Diffs,
      site: {
        readerShot: siteJ.readerShot,
        actShot: siteJ.actShot,
        reloadSelfDiff: siteJ.reloadSelfDiff,
        eraseOk: siteJ.eraseOk,
        errors: siteJ.errors.slice(0, 5),
      },
      legacy: {
        readerShot: legacyJ.readerShot,
        actShot: legacyJ.actShot,
        reloadSelfDiff: legacyJ.reloadSelfDiff,
        eraseOk: legacyJ.eraseOk,
        errors: legacyJ.errors.slice(0, 5),
      },
    });
  }

  const siteQ = await runQuickMap(sitePage, URLS.site, "site");
  const legacyQ = await runQuickMap(legacyPage, URLS.legacy, "legacy");
  const mapPass =
    siteQ.nextPin?.k === legacyQ.nextPin?.k && siteQ.hasGprog === legacyQ.hasGprog;
  if (!mapPass) results.pass = false;
  results.phases.push({ phase: "map-quick", pass: mapPass, siteQ, legacyQ });

  writeFileSync(join(ROOT, "tools/demo-check-last.json"), JSON.stringify(results, null, 2));
  console.log(results.pass ? "PASS" : "FAIL");
  for (const p of results.phases) {
    console.log(`\n== ${p.phase} ${p.pass ? "OK" : "FAIL"} ==`);
    if (p.br4Diffs?.length) console.log("br4:", p.br4Diffs.join("\n"));
    if (p.site?.readerShot) console.log("shots:", p.site.readerShot, p.site.actShot);
  }
  await browser.close();
  process.exit(results.pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});