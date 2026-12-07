#!/usr/bin/env node
/**
 * Parity: site/ vs legacy/story-world-v29.html (+ v29 duo checks on site/)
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
  landing: `${base}/site/`,
  root: `${base}/`,
  site: `${base}/site/play.html`,
  legacy: `${base}/legacy/story-world-v29.html`,
};

/** Keys we expect to match after the same scripted journey */
const BR4_WATCH = ["br4_world", "br4_game", "br4_act", "br4_mem", "br4_marks", "br4_duo"];

function stripVolatile(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripVolatile);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (
      k === "t" ||
      k === "readStart" ||
      k === "nexts" ||
      k === "lastBoss" ||
      k === "boss" ||
      k === "stars" ||
      k === "at" ||
      k === "asks"
    )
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
    if (sa !== sb) diffs.push(`${k}: site=${sa} legacy=${sb}`);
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

async function runV29DuoChecks(page) {
  mkdirSync(MEDIA, { recursive: true });
  await installFreshStorageOnce(page);
  await page.goto(URLS.site, { waitUntil: "domcontentloaded" });
  await waitMap(page);
  await pickBuddyIfNeeded(page);

  await page.evaluate(() => {
    const g = JSON.parse(localStorage.getItem("br4_game") || "null") || {
      mascot: "inky",
      mname: "Inky",
      tut: 2,
      snd: 0,
      stars: 0,
      asks: {},
      objs: {},
      sec: {},
      seenItems: {},
      stage: 0,
      boss: {},
    };
    g.tut = 2;
    g.mascot = g.mascot || "inky";
    localStorage.setItem("br4_game", JSON.stringify(g));
    const w = JSON.parse(localStorage.getItem("br4_world") || "{}");
    w.seen = 1;
    localStorage.setItem("br4_world", JSON.stringify(w));
    localStorage.removeItem("br4_duo");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitMap(page);
  await page.evaluate(() => document.querySelector('[data-wgo="newsroom"]')?.click());
  await page.waitForTimeout(700);
  await closeTopModals(page);
  const trainingOk = await page.evaluate(() => {
    const duo = JSON.parse(localStorage.getItem("br4_duo") || "{}");
    if (duo.hud?.newsroom) return false;
    const wdlg = document.getElementById("wdlg");
    if (!wdlg || wdlg.hidden) return true;
    const text = wdlg.textContent || "";
    if (document.querySelector("#wdlg [data-dlead]") && /Where do we start/i.test(text)) return false;
    return true;
  });
  const trainShot = join(MEDIA, "v29-site-training-no-huddle.png");
  await page.screenshot({ path: trainShot, fullPage: false });

  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.setItem("br4_demo_check_clear", "1");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitMap(page);
  await pickBuddyIfNeeded(page);
  await skipTraining(page);
  await page.evaluate(() => {
    localStorage.setItem(
      "br4_duo",
      JSON.stringify({ hud: { newsroom: 1 }, deck: {}, castSeen: 0 })
    );
  });
  await page.evaluate(() => document.querySelector('[data-wgo="newsroom"]')?.click());
  await page.waitForTimeout(450);
  await closeTopModals(page);
  await page.waitForSelector("#wteam", { timeout: 12000 });
  const teamShot = join(MEDIA, "v29-site-team-bar.png");
  await page.screenshot({ path: teamShot, fullPage: false });
  const teamBar = await page.evaluate(() => ({
    nova: !!document.querySelector("#wteam [data-dnova]"),
    quinn: !!document.querySelector("#wteam [data-dquinn]"),
    pocket: !!document.querySelector("#wteam [data-dquinn] .tb"),
  }));

  await closeTopModals(page);
  await jsClick(page, '[data-wtalk="editor"]');
  await page.waitForTimeout(220);
  for (let i = 0; i < 24; i++) {
    if (
      await page
        .locator("#wdlg.dlg.crit [data-wask]")
        .isVisible({ timeout: 250 })
        .catch(() => false)
    )
      break;
    if (
      await page.locator("#wdlg [data-wnext]").isVisible({ timeout: 250 }).catch(() => false)
    ) {
      await jsClick(page, "#wdlg [data-wnext]");
      await page.waitForTimeout(180);
    }
  }
  await page.waitForSelector("#wdlg.dlg.crit [data-wask]", { timeout: 8000 });
  const starsBefore = await page.evaluate(
    () => JSON.parse(localStorage.getItem("br4_game")).stars
  );
  await page.locator("#wdlg.dlg.crit [data-wask]").first().click();
  await page.waitForTimeout(450);
  const hardQ = await page.evaluate((before) => {
    const g = JSON.parse(localStorage.getItem("br4_game"));
    const d = JSON.parse(localStorage.getItem("br4_duo") || "{}");
    const toasts = [...document.querySelectorAll(".toast")].map((t) => t.textContent || "");
    const deckKeys = Object.keys(d.deck || {});
    return {
      starDelta: g.stars - before,
      hasDuoDeck: deckKeys.length > 0,
      goodQToast: toasts.some((t) => /Good question/i.test(t)),
      hardBanner: toasts.some((t) => /Hard question answered|New kind of question/i.test(t)),
    };
  }, starsBefore);

  const pass =
    trainingOk &&
    teamBar.nova &&
    teamBar.quinn &&
    hardQ.starDelta === 2 &&
    hardQ.hasDuoDeck &&
    !hardQ.goodQToast;

  return {
    pass,
    trainingOk,
    teamBar,
    hardQ,
    teamShot,
    trainShot,
  };
}

/** Newsroom pin must stay map-anchored while tutorial adds .tutok (not flow to bottom-right). */
async function checkNewsroomPinPosition(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.pin[data-wgo="newsroom"]');
    const stage = el?.closest(".stage.map");
    if (!el || !stage) return { ok: false, reason: "missing-pin" };
    const r = el.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const relTop = (r.top - sr.top) / sr.height;
    const relLeft = (r.left - sr.left) / sr.width;
    const ok =
      cs.position === "absolute" &&
      relTop < 0.28 &&
      relLeft > 0.72 &&
      el.classList.contains("tutok");
    return { ok, position: cs.position, relTop, relLeft, tutok: el.classList.contains("tutok") };
  });
}

/** Scene hotspots (.hs.obj, .hs.read) must stay stage-anchored while tutorial adds .tutok. */
async function checkTrainingSceneHotspots(page) {
  const measure = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      const stage = el?.closest(".stage.scn");
      if (!el || !stage) return { ok: false, reason: "missing", sel: s };
      const r = el.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        position: cs.position,
        tutok: el.classList.contains("tutok"),
        relTop: (r.top - sr.top) / sr.height,
        relBottom: (r.bottom - sr.top) / sr.height,
        relLeft: (r.left - sr.left) / sr.width,
      };
    }, sel);

  const advanceDlg = async () => {
    for (let i = 0; i < 15; i++) {
      const b = page.locator("#wdlg .acts button.tutok:not([data-act]):not([data-wread])");
      if (!(await b.count())) break;
      await b.first().click({ force: true });
      await page.waitForTimeout(160);
    }
  };

  await page.locator('.pin[data-wgo="newsroom"]').click({ force: true });
  await page.waitForTimeout(350);
  await advanceDlg();
  await page.waitForTimeout(250);

  const pm = await measure('[data-wobj="screen"]');
  pm.ok =
    pm.position === "absolute" &&
    pm.tutok === true &&
    pm.relTop >= 0.04 &&
    pm.relTop <= 0.15 &&
    pm.relBottom <= 0.65;

  await page.locator('[data-wobj="screen"].tutok').click({ force: true });
  await page.waitForTimeout(220);
  await advanceDlg();
  await page.waitForTimeout(250);

  const door = await measure(".stage [data-wread]");
  door.ok =
    door.position === "absolute" &&
    door.tutok === true &&
    door.relTop >= 0.55 &&
    door.relTop <= 0.72 &&
    door.relBottom <= 0.9;

  return { ok: pm.ok && door.ok, protestMap: pm, storyDoor: door };
}

const luminance = ([r, g, b]) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const parseRgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
function contrastRatio(fg, bg) {
  const a = luminance(parseRgb(fg));
  const b = luminance(parseRgb(bg));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const sceneState = (page) =>
  page.evaluate(() => ({
    worldVisible: !document.getElementById("world").hidden,
    isMap: !!document.querySelector("#world .stage.map"),
    isScene: !!document.querySelector("#world .stage.scn"),
    place: document.querySelector("#world .stage.scn")?.closest("#world")
      ? [...document.querySelectorAll("#world [data-wtalk],#world [data-wobj]")]
          .map((e) => e.dataset.wtalk || e.dataset.wobj)
          .join(",")
      : "",
    title: document.querySelector("#world .whead b, #world .whead h1, #world header b")?.textContent || "",
  }));

/** Reader banner contrast (dark theme) + "Back to the scene" returns to the originating scene. */
async function runReaderUiChecks(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1024, height: 767 },
    colorScheme: "dark",
  });
  const out = { pass: true };
  try {
    const page = await ctx.newPage();
    await installFreshStorageOnce(page);
    await page.goto(URLS.site, { waitUntil: "domcontentloaded" });
    await waitMap(page);
    await pickBuddyIfNeeded(page);
    await waitMap(page);
    const advance = async () => {
      for (let i = 0; i < 20; i++) {
        const b = page.locator("#wdlg .acts button.tutok:not([data-act]):not([data-wread])");
        if (!(await b.count())) break;
        await b.first().click({ force: true });
        await page.waitForTimeout(150);
      }
    };
    await page.locator('.pin[data-wgo="newsroom"]').click({ force: true });
    await page.waitForTimeout(350);
    await advance();
    await page.waitForTimeout(250);
    await page.locator('[data-wobj="screen"].tutok').click({ force: true });
    await page.waitForTimeout(250);
    await advance();
    await page.waitForTimeout(250);
    await page.locator(".stage [data-wread].tutok").click({ force: true });
    await page.waitForSelector("#screen .gcoachr", { timeout: 15000 });
    await page.waitForTimeout(400);

    const banner = await page.evaluate(() => {
      const el = document.querySelector("#screen .gcoachr");
      const p = el.querySelector("p");
      const cs = (n) => getComputedStyle(n);
      return {
        bg: cs(el).backgroundColor,
        color: cs(p).color,
        boldColor: cs(p.querySelector("b")).color,
        boldWeight: cs(p.querySelector("b")).fontWeight,
      };
    });
    banner.ratio = contrastRatio(banner.color, banner.bg);
    banner.boldRatio = contrastRatio(banner.boldColor, banner.bg);
    banner.ok = banner.ratio >= 7 && banner.boldRatio >= 7 && +banner.boldWeight >= 600;
    mkdirSync(MEDIA, { recursive: true });
    out.bannerShot = join(MEDIA, "v29-training-banner-contrast-fixed.png");
    await page.locator("#screen .gcoachr").screenshot({ path: out.bannerShot });
    out.banner = banner;

    await jsClick(page, "#back");
    await page.waitForTimeout(600);
    out.trainingBack = await sceneState(page);
    out.trainingBack.ok = out.trainingBack.isScene && !out.trainingBack.isMap && /editor/.test(out.trainingBack.place);

    await page.evaluate(() => {
      localStorage.setItem(
        "br4_game",
        JSON.stringify({ mascot: "inky", mname: "Inky", tut: 9, snd: 0, stars: 0, asks: {}, objs: {}, sec: {}, seenItems: {}, stage: 0, boss: {} })
      );
      localStorage.setItem(
        "br4_world",
        JSON.stringify({ seen: 1, tut: 9, intro: { newsroom: 1, paris: 1 }, clear: { newsroom: 1 }, talk: {} })
      );
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitMap(page);

    const openParisReader = async () => {
      await page.evaluate(() => document.querySelector("[data-wmap]")?.click());
      await page.waitForTimeout(250);
      await page.evaluate(() => document.querySelector('[data-wgo="paris"]')?.click());
      await page.waitForTimeout(450);
      await closeTopModals(page);
      await page.waitForSelector(".stage.scn [data-wread]", { timeout: 8000 });
      await jsClick(page, ".stage [data-wread]");
      await page.waitForFunction(() => document.body.classList.contains("inscene"), { timeout: 8000 });
      await page.waitForTimeout(300);
    };
    const parisOk = (st) => st.isScene && !st.isMap && /lea/.test(st.place);

    await openParisReader();
    await jsClick(page, "#back");
    await page.waitForTimeout(600);
    out.parisBottomBack = await sceneState(page);
    out.parisBottomBack.ok = parisOk(out.parisBottomBack);
    out.backShot = join(MEDIA, "v29-back-to-scene-fixed.png");
    await page.screenshot({ path: out.backShot, fullPage: false });

    await openParisReader();
    await toggleLenses(page);
    await jsClick(page, "#back");
    await page.waitForTimeout(600);
    out.parisBackAfterLenses = await sceneState(page);
    out.parisBackAfterLenses.ok = parisOk(out.parisBackAfterLenses);

    await openParisReader();
    await jsClick(page, "#screen [data-wback]");
    await page.waitForTimeout(600);
    out.parisHeaderBack = await sceneState(page);
    out.parisHeaderBack.ok = parisOk(out.parisHeaderBack);

    out.pass =
      banner.ok &&
      out.trainingBack.ok &&
      out.parisBottomBack.ok &&
      out.parisBackAfterLenses.ok &&
      out.parisHeaderBack.ok;
  } finally {
    await ctx.close();
  }
  return out;
}

async function runLandingChecks(ctx) {
  const out = { checks: {} };
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    try {
      localStorage.clear();
    } catch (_) {}
  });
  await page.goto(URLS.landing, { waitUntil: "domcontentloaded" });
  out.checks.title = await page.title();
  out.checks.hasBridgeReader = /Bridge Reader/i.test(out.checks.title);
  const cta = page.locator("#cta-play");
  out.checks.ctaHref = await cta.getAttribute("href");
  out.checks.ctaTextFresh = (await cta.textContent())?.trim();
  out.checks.noBoot = await page.evaluate(
    () => !document.querySelector('script[src*="boot.js"]')
  );
  out.checks.noWorldon = await page.evaluate(
    () => !document.documentElement.classList.contains("worldon")
  );
  out.checks.promoVideo = await page.evaluate(() => {
    const v = document.querySelector("video.promo-video");
    if (!v) return { ok: false, reason: "missing" };
    const src =
      v.querySelector("source")?.getAttribute("src") || v.getAttribute("src") || "";
    return {
      ok:
        v.hasAttribute("controls") &&
        v.hasAttribute("muted") &&
        v.hasAttribute("playsinline") &&
        v.getAttribute("preload") === "metadata" &&
        !!v.getAttribute("poster") &&
        /bridge-reader-promo\.mp4$/.test(src) &&
        !v.hasAttribute("autoplay"),
      src,
      poster: v.getAttribute("poster"),
    };
  });
  const freshOk =
    out.checks.hasBridgeReader &&
    out.checks.ctaHref === "play.html" &&
    /Enter the story world/i.test(out.checks.ctaTextFresh || "") &&
    out.checks.noBoot &&
    out.checks.noWorldon &&
    out.checks.promoVideo?.ok === true;
  await page.close();

  const continuePage = await ctx.newPage();
  await continuePage.addInitScript(() => {
    localStorage.setItem(
      "br4_game",
      JSON.stringify({ mascot: "inky", mname: "Inky", tut: 9 })
    );
  });
  await continuePage.goto(URLS.landing, { waitUntil: "domcontentloaded" });
  out.checks.ctaContinue = (await continuePage.locator("#cta-play").textContent())?.trim();
  const continueOk = /Continue the story/i.test(out.checks.ctaContinue || "");

  const rootPage = await ctx.newPage();
  await rootPage.goto(URLS.root, { waitUntil: "domcontentloaded" });
  await rootPage.waitForTimeout(300);
  out.checks.rootTitle = await rootPage.title();
  const onLanding =
    /Bridge Reader/i.test(out.checks.rootTitle) &&
    !(await rootPage.evaluate(() => document.documentElement.classList.contains("worldon")));
  await continuePage.close();
  await rootPage.close();

  const pass = freshOk && continueOk && onLanding;
  return { pass, onLanding, ...out };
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
  const hasGprog = await page.locator(".gprog").isVisible();
  const newsroomPin =
    name === "site" ? await checkNewsroomPinPosition(page) : { ok: true, skipped: true };
  const sceneHotspots =
    name === "site" ? await checkTrainingSceneHotspots(page) : { ok: true, skipped: true };
  return {
    nextPin,
    hasGprog,
    newsroomPin,
    sceneHotspots,
  };
}

async function main() {
  const browser = await chromium.launch({ headless: !headed });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const sitePage = await ctx.newPage();
  const legacyPage = await ctx.newPage();
  await installFreshStorageOnce(sitePage);
  await installFreshStorageOnce(legacyPage);

  const results = { pass: true, phases: [] };

  if (!args.includes("--reader-only")) {
    const landing = await runLandingChecks(ctx);
    if (!landing.pass) results.pass = false;
    results.phases.push({ phase: "landing-cta", pass: landing.pass, ...landing });
  }

  if (!quickOnly && !args.includes("--reader-only")) {
    const duoPage = await ctx.newPage();
    await installFreshStorageOnce(duoPage);
    const duo = await runV29DuoChecks(duoPage);
    await duoPage.close();
    if (!duo.pass) results.pass = false;
    results.phases.push({
      phase: "duo-v29-site",
      pass: duo.pass,
      trainingOk: duo.trainingOk,
      teamBar: duo.teamBar,
      hardQ: duo.hardQ,
      shots: [duo.teamShot, duo.trainShot],
    });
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

  const readerUi = await runReaderUiChecks(browser);
  if (args.includes("--reader-only")) {
    console.log(JSON.stringify(readerUi, null, 1));
    await browser.close();
    process.exit(readerUi.pass ? 0 : 1);
  }
  if (!readerUi.pass) results.pass = false;
  results.phases.push({ phase: "reader-ui-site", ...readerUi });

  const siteQ = await runQuickMap(sitePage, URLS.site, "site");
  const legacyQ = await runQuickMap(legacyPage, URLS.legacy, "legacy");
  const mapPass =
    siteQ.nextPin?.k === legacyQ.nextPin?.k &&
    siteQ.hasGprog === legacyQ.hasGprog &&
    siteQ.newsroomPin?.ok === true &&
    siteQ.sceneHotspots?.ok === true;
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