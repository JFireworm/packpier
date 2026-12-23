// Runs in a fresh browser profile against the built renderer and a synthetic Codex document.
import "packpier-test-host";
import { createWindowEffects } from "packpier-test-effects";

function check(value, detail) {
  if (!value) throw Error(detail);
}

async function checkTransparentWindow(effects, storageKey) {
  const fixture = document.createElement("div");
  fixture.innerHTML = `<style>
      #window-fixture { position: fixed; top: 16px; left: 16px; width: 320px; z-index: 100; }
      #window-fixture { --color-surface: #bad0dd; --color-text: #09243b; }
      .fixture-backing::before { content: ""; background: rgb(25, 25, 26); }
      .fixture-backing::after { content: ""; outline: 1px solid grey; }
      .overlappingThreadFade-fixture { --app-shell-content-fade: linear-gradient(currentColor 24%, transparent); }
      #overlap-fade { background-image: var(--app-shell-content-fade); pointer-events: none; }
      #divider { height: 1px; }
      #timeline { height: 240px; overflow-y: auto; }
      #transcript { height: 720px; background: blue; }
      #top-fade, #new-fade, #footer-fade::before { background-image: linear-gradient(transparent, white); }
      #top-fade, #footer-fade { position: absolute; left: 0; right: 0; pointer-events: none; z-index: 2; }
      #top-fade { top: 0; height: 36px; }
      #footer-fade { bottom: 0; height: 52px; }
      #composer { position: absolute; right: 10px; bottom: 8px; pointer-events: auto; }
      #footer-fade::before, #footer-fade::after { content: ""; }
      #footer-fade::after, #composer, #dialog { background-color: white; }
    </style>
    <div class="macos-window-backdrop" style="opacity: 0"></div>
    <div class="fixture-backing" data-app-shell-surface-backing="true"></div>
    <section id="window-fixture" data-app-shell-main-surface="default">
      <div id="divider" data-app-shell-rail-header-divider></div>
      <div class="overlappingThreadFade-fixture">
        <div id="overlap-fade" data-app-shell-fade aria-hidden="true" class="pointer-events-none"></div>
      </div>
      <div id="new-fade" aria-hidden="true" data-app-shell-fade class="pointer-events-none bg-[image:var(--app-shell-content-fade)]"></div>
      <div id="top-fade" aria-hidden="true" class="pointer-events-none bg-[image:var(--app-shell-content-fade,linear-gradient(to_bottom,currentColor,transparent))]"></div>
      <div id="timeline" data-app-action-timeline-scroll>
        <div id="transcript" class="[container-name:thread-content]">Chat content</div>
        <div id="footer-fade" class="pointer-events-none absolute">
          <div data-thread-scroll-footer="true">
            <div data-thread-composer-backdrop><div id="surface" data-composer-surface-variant="default"><textarea id="composer" data-composer-body></textarea></div>
              <div id="inline-editor" data-composer-surface-variant="inline"></div>
            </div>
          </div>
        </div>
      </div>
      <div data-app-shell-tab-panel-controller="preview">
        <div id="tab-canvas" class="bg-surface h-full" style="background-color:white"></div>
        <div id="dialog" role="dialog" class="bg-surface">
          <div class="bg-surface h-full" style="background-color:white;box-shadow:0 2px 10px black">
            <img alt="" style="width:80px;height:50px;object-fit:cover">
          </div>
        </div>
      </div>
    </section>`;
  document.body.append(fixture);
  const backdrop = fixture.querySelector(".macos-window-backdrop");
  const topFade = fixture.querySelector("#top-fade");
  const footerFade = fixture.querySelector("#footer-fade");
  const backing = fixture.querySelector(".fixture-backing");
  const overlap = fixture.querySelector("#overlap-fade");
  const paint = () => ({
    backing: getComputedStyle(backing, "::before").backgroundColor,
    outline: getComputedStyle(backing, "::after").outlineStyle,
    overlapImage: getComputedStyle(overlap).backgroundImage,
    overlapMask: getComputedStyle(overlap).maskImage,
    overlapFilter: getComputedStyle(overlap).backdropFilter,
    backdrop: getComputedStyle(backdrop).opacity,
    topFade: getComputedStyle(topFade).backgroundImage,
    newFade: getComputedStyle(fixture.querySelector("#new-fade")).backgroundImage,
    footerFade: getComputedStyle(footerFade, "::before").backgroundImage,
    footerFill: getComputedStyle(footerFade, "::after").backgroundColor,
  });
  const timeline = fixture.querySelector("#timeline");
  const transcript = fixture.querySelector("#transcript");
  let scrollListeners = 0;
  const add = timeline.addEventListener.bind(timeline);
  timeline.addEventListener = (type, ...args) => {
    if (type === "scroll") scrollListeners++;
    add(type, ...args);
  };
  let rectReads = 0;
  const measure = transcript.getBoundingClientRect.bind(transcript);
  transcript.getBoundingClientRect = () => { rectReads++; return measure(); };
  const writes = [];
  const observer = new MutationObserver(records => writes.push(...records));
  observer.observe(transcript, { attributes: true });
  const previous = localStorage.getItem(storageKey);
  const preview = fixture.querySelector("#dialog img");
  const previewPaint = () => {
    const style = getComputedStyle(preview.parentElement);
    return [style.backgroundColor, style.boxShadow, getComputedStyle(preview).filter,
      preview.offsetWidth, preview.offsetHeight].join("|");
  };
  const originalPreview = previewPaint();
  const nativePaint = paint();
  const surface = fixture.querySelector("#window-fixture");
  const state = { enabled: true, packages: [{ id: "custom-background" }] };
  const clipRemoved = () => getComputedStyle(transcript).clipPath === "none" &&
    !transcript.hasAttribute("data-packpier-cbgp-transcript-clip") &&
    !transcript.style.getPropertyValue("--ct-cbgp-transcript-clip");
  const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
  for (const kind of ["transparent", "url"]) {
    for (const frostEnabled of [false, true]) {
      const blurEnabled = kind === "url" && frostEnabled;
      localStorage.setItem(storageKey, JSON.stringify({ kind, url: image, frostEnabled,
        backgroundFrostEnabled: blurEnabled, backgroundFrostStrength: 0.5 }));
      effects.apply(state);
      check(document.documentElement.hasAttribute("data-packpier-cbgp-theme"), kind + " did not mount");
      check(document.documentElement.hasAttribute("data-packpier-cbgp-transparent") === (kind === "transparent"),
        "Wrong transparent marker");
      const protectedPaint = paint();
      check(getComputedStyle(fixture.querySelector("#tab-canvas")).backgroundColor === "rgba(0, 0, 0, 0)",
        "The preview exception also restored the tab backing");
      check(previewPaint() === originalPreview, "Preview shadow, fill, filter or dimensions changed");
      const imageLayer = document.querySelector("[data-packpier-cbgp-wallpaper]");
      check((getComputedStyle(imageLayer, "::before").filter !== "none") === blurEnabled,
        "Wallpaper blur should run only for a blurred image");
      check(nativePaint.backing === "rgb(25, 25, 26)" && protectedPaint.backing === "rgba(0, 0, 0, 0)" &&
        protectedPaint.outline === "solid", "Workspace backing covered wallpaper or lost outline");
      check(nativePaint.overlapImage.startsWith("linear-gradient(") && protectedPaint.overlapImage === "none" &&
        protectedPaint.overlapMask === nativePaint.overlapImage && protectedPaint.overlapFilter !== "none" &&
        getComputedStyle(overlap).pointerEvents === "none", "Overlapping title lost its protective fade");
      footerFade.classList.replace("absolute", "footer-fixture");
      check(JSON.stringify(paint()) === JSON.stringify(protectedPaint), "CSS-module footer lost protection");
      footerFade.classList.replace("footer-fixture", "absolute");
      const fill = id => getComputedStyle(fixture.querySelector(id)).getPropertyValue("--composer-layout-surface-fill");
      check(protectedPaint.newFade === "none" && Boolean(fill("#surface")) === frostEnabled &&
        !fill("#inline-editor"), "New shell fade or composer material leaked");
      check(protectedPaint.topFade === "none" && protectedPaint.footerFade.startsWith("linear-gradient(") &&
        protectedPaint.footerFill !== "rgba(0, 0, 0, 0)" && protectedPaint.footerFill !== nativePaint.footerFill,
        "The footer must keep a tinted solid surface and fade: " + JSON.stringify(protectedPaint));
      check(getComputedStyle(fixture.querySelector("#dialog")).backgroundColor === "rgb(255, 255, 255)",
        "Background override affected dialogs");
      const frost = document.querySelector("[data-packpier-cbgp-window-frost]");
      check(Boolean(frost && !frost.hidden) === frostEnabled, "Wrong control frost state");
      if (frostEnabled && kind === "url") {
        const page = document.createElement("div");
        page.style.display = "contents";
        page.dataset.appShellActivePage = "true";
        const hidden = document.createElement("div");
        hidden.dataset.appShellMainSurface = "default";
        hidden.hidden = true;
        const pane = document.createElement("div");
        pane.dataset.appShellMainSurface = "default";
        pane.style.cssText = "position:fixed;inset:10px auto auto 355px;width:66px;height:80px";
        page.append(hidden, pane);
        fixture.before(page);
        await new Promise(resolve => setTimeout(resolve, 130));
        check(!frost.hidden && frost.style.clipPath.includes("355px 10px"), "Hidden tab stole the cutout");
        const split = pane.cloneNode();
        split.style.left = "432px";
        page.append(split);
        await new Promise(resolve => setTimeout(resolve, 130));
        check(frost.style.clipPath.includes("355px 10px") && frost.style.clipPath.includes("432px 10px"),
          "Missing split-pane frost cutout");
        pane.setAttribute("aria-hidden", "true");
        await new Promise(resolve => setTimeout(resolve, 130));
        check(!frost.style.clipPath.includes("355px 10px") && frost.style.clipPath.includes("432px 10px"),
          "Tab change retained a hidden cutout");
        page.remove();
        await new Promise(resolve => setTimeout(resolve, 130));
      }
      transcript.style.height = "12000px";
      for (const zoom of [1, 1.25, 0.8]) {
        fixture.style.zoom = String(zoom);
        window.dispatchEvent(new Event("resize"));
        await new Promise(resolve => setTimeout(resolve, 90));
        writes.length = 0;
        observer.takeRecords();
        for (const offset of [20, 6500, 9300]) {
          timeline.scrollTop = offset;
          timeline.dispatchEvent(new Event("scroll"));
        }
        await new Promise(resolve => setTimeout(resolve, 40));
        const bounds = timeline.getBoundingClientRect();
        const x = bounds.left + 16;
        const above = document.elementsFromPoint(x, bounds.top - 3);
        const below = document.elementsFromPoint(x, bounds.top + 4);
        check(!above.includes(transcript) && below.includes(transcript),
          `Native top boundary at zoom ${zoom}: ${above.map(node => node.id)} / ${below.map(node => node.id)}`);
        check(clipRemoved() && !writes.length && !rectReads && !scrollListeners,
          "Scrolling scheduled legacy transcript work");
        if (frostEnabled) {
          const { left, top, right, bottom } = surface.getBoundingClientRect();
          const polygon = [...frost.style.clipPath.matchAll(/(-?[\d.]+)px/g)].map(match => Number(match[1]));
          check(frost.parentElement === document.body && frost.currentCSSZoom === 1 &&
            [left, top, right, top, right, bottom, left, bottom].every((value, i) =>
              Math.abs(polygon[i + 10] - value) < 0.01), "The frost cutout did not follow the zoomed surface");
        }
      }
      footerFade.style.height = "96px";
      const composer = fixture.querySelector("#composer").getBoundingClientRect();
      check(document.elementFromPoint(composer.x + 8, composer.y + 8)?.id === "composer",
        "The footer protection intercepted the composer");
      footerFade.style.removeProperty("height");
      fixture.style.removeProperty("zoom");
      effects.apply({ ...state, enabled: false });
      check(clipRemoved() && JSON.stringify(paint()) === JSON.stringify(nativePaint), "Native footer paint did not recover");
    }
  }
  observer.disconnect();
  if (previous === null) localStorage.removeItem(storageKey);
  else localStorage.setItem(storageKey, previous);
  fixture.remove();
}

function checkHistoryMenuZoom(dialog) {
  const card = dialog.querySelector('[data-slot="favorites-grid"] .ct-cbgp-history-card');
  for (const zoom of [1.25, 0.8]) {
    dialog.style.zoom = String(zoom);
    const dispatchMenu = event => {
      card.dispatchEvent(event);
      const menu = dialog.querySelector("[data-packpier-cbgp-context-menu]");
      check(menu?.matches(":popover-open") && Math.abs(menu.currentCSSZoom - zoom) < 0.01,
        "The history popover must stay inside the zoomed settings pane");
      return menu.getBoundingClientRect();
    };
    const close = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    const near = (actual, target) => Math.abs(actual - target) < 1;
    const point = dispatchMenu(new MouseEvent("contextmenu", { clientX: 200, clientY: 140 }));
    check(near(point.left, 200) && near(point.top, 140), "History menu missed its pointer anchor at zoom " + zoom);
    close();
    const edge = dispatchMenu(new MouseEvent("contextmenu", { clientX: innerWidth - 1, clientY: innerHeight - 1 }));
    check(near(edge.right, innerWidth - 8) && near(edge.bottom, innerHeight - 8),
      "History menu exceeded viewport edges at zoom " + zoom);
    close();
    const button = card.getBoundingClientRect();
    const keyboard = dispatchMenu(new KeyboardEvent("keydown", { key: "F10", shiftKey: true }));
    const clamp = (position, limit) => Math.max(8, Math.min(position, limit - 8));
    check(near(keyboard.left, clamp(button.left + 12, innerWidth - keyboard.width)) &&
      near(keyboard.top, clamp(button.bottom + 4, innerHeight - keyboard.height)),
      "History menu missed its keyboard anchor at zoom " + zoom);
    close();
  }
  dialog.style.removeProperty("zoom");
}

function nativeRailRects(rail) {
  return JSON.stringify([...rail.querySelectorAll("button")].map(button => button.getBoundingClientRect().toJSON()));
}

async function checkSignWithoutRail(effects, rail) {
  const slot = document.createComment("late navigation");
  rail.replaceWith(slot);
  let writes = 0, clicks = 0;
  const button = document.createElement("button");
  button.onclick = () => clicks++;
  document.body.append(button);
  // Break the old observer loop even if timers never get a turn.
  const guard = new MutationObserver(records => {
    writes += records.filter(r => r.target.matches(".packpier-p-sign")).length;
    if (writes > 10) slot.replaceWith(rail);
  });
  guard.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  try {
    effects.apply({ enabled: true, packages: [{ id: "p-sign" }] });
    const sign = document.querySelector(".packpier-p-sign");
    await new Promise(resolve => setTimeout(() => { button.click(); resolve(); }, 0));
    check(sign?.hidden && writes <= 1 && clicks === 1, "Missing rail blocked input or retriggered visibility");
    for (let cycle = 0; cycle < 2; cycle++) {
      slot.replaceWith(rail);
      await new Promise(resolve => setTimeout(resolve, 0));
      check(!sign.hidden && rail.querySelector("button").getBoundingClientRect().top -
        sign.getBoundingClientRect().bottom === 8, "Late rail did not recover P-Sign");
      rail.replaceWith(slot);
      await new Promise(resolve => setTimeout(resolve, 0));
      check(sign.hidden && writes <= 3 + 2 * cycle, "Rail removal restarted the observer loop");
    }
  } finally {
    guard.disconnect();
    effects.close();
    slot.replaceWith(rail);
    button.remove();
  }
  check(!document.querySelector(".packpier-p-sign"), "Missing-rail sign survived shutdown");
}

async function checkFlatSidebar(rail) {
  const old = document.querySelector("aside[data-sidebar-navigation-root]");
  const flat = document.createElement("aside");
  flat.setAttribute("data-sidebar-navigation-root", "");
  flat.style.cssText = "position:fixed;inset:0 auto auto 0;width:380px;height:310px;display:flex;flex-direction:column;z-index:80";
  flat.innerHTML = `<nav style="flex:1"><section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Pinned">
    <div style="display:flex;align-items:center;gap:8px">
      <div style="flex:1;min-width:0"><h2 style="display:flex;margin:0">
        <button style="flex:1;height:29px;min-width:0" data-app-action-sidebar-section-toggle aria-expanded="true">Pinned</button>
      </h2></div><button id="native-more">…</button>
    </div><div role="list"></div></section></nav>
    <div><div id="bottom" style="display:flex;align-items:center;gap:6px;height:46px">
      <div style="flex:1;min-width:0"><button aria-haspopup="menu" style="width:100%">Profile</button></div>
      <div><button style="width:36px;height:36px">A</button><button style="width:36px;height:36px">B</button></div>
    </div></div>`;
  const wait = () => new Promise(resolve => setTimeout(resolve, 60));
  old.replaceWith(flat);
  rail.setAttribute("inert", "");
  const row = flat.querySelector("#bottom");
  const actions = row.lastElementChild;
  const native = actions.getBoundingClientRect().left;
  const toggle = flat.querySelector("h2 button");
  const original = document.documentElement.lang;
  const intervals = new Set();
  const startInterval = window.setInterval, stopInterval = window.clearInterval;
  window.setInterval = (callback, ms, ...args) => {
    const id = startInterval(callback, ms, ...args);
    if (ms === 5000) intervals.add(id);
    return id;
  };
  window.clearInterval = id => { intervals.delete(id); stopInterval(id); };
  document.documentElement.lang = "en-GB";
  const effects = createWindowEffects({ prismService: { on: () => () => {}, invoke: () => ({
    account: "fixture", preferences: { mode: "project", colors: {}, inheritance: {} },
    projects: [], threads: [], threadProjects: {}, language: "zh-CN",
  }) } });
  try {
    const result = effects.apply({ enabled: true, packages: [{ id: "p-sign" }, { id: "prism" }] });
    check(result.mounted.length === 2, JSON.stringify(result));
    await wait();
    const sign = row.querySelector(".packpier-p-sign");
    check(sign && !sign.hidden && native === actions.getBoundingClientRect().left, "Horizontal P-Sign displaced actions");
    const box = sign.getBoundingClientRect();
    check(box.right < native && row.querySelector("button").getBoundingClientRect().right < box.left &&
      sign.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
    "P-Sign hit area overlaps the profile or footer actions");
    flat.style.overflow = "hidden";
    sign.querySelector(".pp-sign-anchor").focus();
    const shortcuts = sign.querySelectorAll(".pp-sign-tools button");
    for (const [width, zoom] of [[380, 1.1], [285, 0.8], [285, 1.25], [380, 1]]) {
      flat.style.width = width + "px";
      flat.style.zoom = String(zoom);
      await wait();
      for (const shortcut of shortcuts) {
        shortcut.focus();
        const tip = shortcut.querySelector(".pp-sign-tip");
        const label = tip?.getBoundingClientRect();
        const panel = flat.getBoundingClientRect();
        const tray = sign.querySelector(".pp-sign-tools").getBoundingClientRect();
        check(label?.width > 0 && tip.scrollWidth <= tip.clientWidth && label.left >= panel.left + 4 &&
          label.right < tray.left && label.top >= panel.top && label.bottom <= panel.bottom,
        "Docked shortcut label clipped at " + width + "/" + zoom + JSON.stringify({ label, panel, tray }));
      }
    }
    check(shortcuts.length === 2, "Missing background shortcuts");
    sign.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const mode = flat.querySelector(".prism-tools button");
    check(mode?.title === "Group by project", "Prism did not follow the Codex language");
    for (const [width, part] of [[380,"span:first-child"],[232,".prism-short"],[180,".prism-compact"]]) {
      flat.style.width = width + "px";
      flat.style.zoom = width === 232 ? "1.1" : "1";
      await wait();
      const r = mode.getBoundingClientRect(), t = toggle.getBoundingClientRect();
      check(mode.querySelector(part).getClientRects().length && Math.abs((r.top+r.bottom-t.top-t.bottom)/2) < 1 &&
        t.right <= r.left && r.right <= flat.querySelector("#native-more").getBoundingClientRect().left,
      "Prism wrapped or overlapped native actions at " + width);
    }
    flat.style.width = "380px";
    toggle.setAttribute("aria-expanded", "false");
    await wait();
    check(!mode.isConnected && !flat.querySelector("[data-prism-heading]"), "Collapsed heading retained controls");
    toggle.setAttribute("aria-expanded", "true");
    document.documentElement.lang = "zh-CN";
    await wait();
    check(mode.isConnected && mode.title === "按项目聚合" && flat.querySelectorAll(".prism-tools").length === 1,
      "Language switch or expanded heading lost the toolbar");
    actions.insertAdjacentHTML("afterbegin", '<div role="progressbar" style="display:inline-block;width:24px"></div>');
    await wait();
    check(!sign.hidden && sign.getBoundingClientRect().right < actions.getBoundingClientRect().left,
      "New horizontal action overlapped P-Sign");
    actions.firstElementChild.remove();
    check(!intervals.size, "Usage polled without an update");
    await checkWeeklyMeter(flat, actions, sign, wait, intervals);
  } finally {
    effects.close();
    window.setInterval = startInterval;
    window.clearInterval = stopInterval;
    check(!intervals.size, "Usage timer leaked after cleanup");
    check(!flat.querySelector(".pp-weekly-usage"), "Usage meter leaked on disable");
    document.documentElement.lang = original;
    flat.replaceWith(old);
    rail.removeAttribute("inert");
  }
  check(!flat.querySelector(".packpier-p-sign,.prism-tools,[data-prism-heading]"), "Sidebar cleanup failed");
}

async function checkPSignUpdateButton(rail, sign, originalRects) {
  const usage = rail.querySelector("button");
  const update = document.createElement("span");
  update.innerHTML = '<button type="button">Update available</button>';
  check(getComputedStyle(sign).transform === "none", "Legacy P-Sign transform changed the anchor position");
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  function checkTargets(first, gap = 8) {
    const anchor = sign.querySelector(".pp-sign-anchor");
    const mark = sign.getBoundingClientRect();
    const native = first.getBoundingClientRect();
    check(mark.width === 36 && mark.height === 36 && mark.left === native.left &&
      native.top - mark.bottom === gap, "P-Sign did not follow the top visible native layout item");
    for (const button of [anchor, ...rail.querySelectorAll("button")]) {
      if (!button.getClientRects().length) continue;
      const rect = button.getBoundingClientRect();
      const name = button.getAttribute("aria-label") || button.textContent;
      check(button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        name + " does not receive pointer input at its center");
    }
  }
  check(nativeRailRects(rail) === originalRects, "Mounting P-Sign moved native navigation buttons");
  checkTargets(usage);
  const initialTop = sign.getBoundingClientRect().top;
  usage.before(update);
  const withUpdate = nativeRailRects(rail);
  await settle();
  checkTargets(update.firstElementChild);
  check(sign.getBoundingClientRect().top === initialTop - 44, "P-Sign did not move up one native row");
  check(nativeRailRects(rail) === withUpdate, "Following the update button changed native button coordinates");

  const updateButton = update.firstElementChild;
  const icon = updateButton.firstChild;
  const updateTop = updateButton.getBoundingClientRect().top;
  const spinner = document.createElement("div");
  spinner.setAttribute("role", "progressbar");
  spinner.style.cssText = "width:36px;height:36px";
  icon.replaceWith(spinner);
  updateButton.disabled = true;
  updateButton.setAttribute("aria-hidden", "true");
  updateButton.style.opacity = "0";
  update.dataset.state = "loading";
  await settle();
  checkTargets(update);
  check(spinner.getBoundingClientRect().top - sign.getBoundingClientRect().bottom === 8,
    "The progressbar inside the faded update button lost its 8px gap");
  check(nativeRailRects(rail) === withUpdate, "An icon-to-spinner swap displaced native navigation buttons");

  const wrapper = document.createElement("div");
  wrapper.style.display = "contents";
  const busy = document.createElement("div");
  busy.setAttribute("aria-busy", "true");
  busy.dataset.state = "loading";
  busy.style.cssText = "width:36px;height:36px";
  busy.append(spinner);
  wrapper.append(busy);
  const remainingRects = JSON.stringify(JSON.parse(withUpdate).slice(1));
  update.replaceWith(wrapper);
  await settle();
  checkTargets(busy);
  check(busy.getBoundingClientRect().top === updateTop && nativeRailRects(rail) === remainingRects,
    "The busy wrapper or native navigation buttons moved during loading");

  wrapper.replaceWith(update);
  updateButton.append(icon);
  updateButton.disabled = false;
  updateButton.removeAttribute("aria-hidden");
  updateButton.style.removeProperty("opacity");
  delete update.dataset.state;
  await settle();
  checkTargets(updateButton);
  check(nativeRailRects(rail) === withUpdate, "Restoring the update icon displaced native navigation buttons");

  update.style.display = "none";
  await settle();
  checkTargets(usage);
  update.remove();
  await settle();
  checkTargets(usage);
  check(sign.getBoundingClientRect().top === initialTop && nativeRailRects(rail) === originalRects,
    "Removing the update button did not restore the original geometry");

  rail.style.top = "40px";
  rail.style.bottom = "auto";
  await settle();
  checkTargets(usage, 4);
  check(sign.getBoundingClientRect().top === 0, "P-Sign went outside the viewport when its gap was constrained");
  rail.style.top = "24px";
  await settle();
  check(sign.hidden, "P-Sign covered a native button when there was no room for the icon");
  rail.style.removeProperty("top");
  rail.style.removeProperty("bottom");
  await settle();
  checkTargets(usage);

  const destinations = document.createElement("div");
  destinations.setAttribute("data-sidebar-nav-list", "");
  destinations.style.height = "100px";
  const decoration = document.createElement("div");
  decoration.style.cssText = "position:absolute;inset:0;pointer-events:none";
  rail.prepend(destinations);
  rail.append(decoration);
  await settle();
  checkTargets(usage);
  const destination = document.createElement("button");
  destination.style.cssText = "display:block;width:36px;height:36px;position:relative;top:56px";
  destinations.append(destination);
  await settle();
  check(sign.hidden, "P-Sign covered a reordered navigation item");
  destination.remove();
  const loading = document.createElement("div");
  loading.setAttribute("role", "progressbar");
  loading.style.cssText = "width:36px;height:36px;margin-bottom:8px";
  destinations.after(loading);
  const official = nativeRailRects(rail);
  await settle();
  checkTargets(loading);
  check(nativeRailRects(rail) === official, "Rail layout shifted while showing the progress indicator");
  loading.remove();
  decoration.remove();
  destinations.remove();
  await settle();
  checkTargets(usage);
}

async function checkWeeklyMeter(flat, actions, sign, wait, intervals) {
  // Model the companion footer: the update replaces usage, but the
  // committed footer still receives both React elements.
  const weekly = { limit_window_seconds: 604800, used_percent: 89, reset_at: Date.now()/1000 + 600 };
  const limits = { primary_window: weekly, secondary_window: null };
  const usage = { props: { currentAccount: { id: "a" }, usage: {
    account_id: "a", rate_limit: limits, ambient_usage: { default: { source: { kind: "included" } } },
  } } };
  const meter = () => flat.querySelector(".pp-weekly-usage");
  const render = async (state, selected = true) => {
    const update = state ? { props: { appUpdateLifecycleState: state } } : null;
    const props = { children: { props: { children: [selected && update ? update : usage, {}] } } };
    const footer = { update, usage, profile: {}, fallback: {} };
    actions.__reactProps$fixture = props;
    actions.__reactFiber$fixture = { memoizedProps: props, return: { memoizedProps: footer } };
    actions.firstElementChild.dataset.state = state || "idle";
    await wait();
  };
  check(!meter(), "Unexpected duplicate usage ring");
  for (const [state, zoom] of [["ready", 1], ["downloading", 1.25], ["installing", .8]]) {
    flat.style.zoom = zoom;
    const before = actions.getBoundingClientRect().left;
    await render(state);
    const dot = meter(), r = dot?.getBoundingClientRect();
    check(dot && flat.querySelectorAll(".pp-weekly-usage").length === 1 &&
      dot.getAttribute("aria-label").includes("11%") && dot.querySelector("[stroke-dashoffset]").getAttribute("stroke-dashoffset") === "89",
    "Wrong weekly quota " + state);
    check(sign.getBoundingClientRect().right < r.left && r.right < before && actions.getBoundingClientRect().left === before &&
      document.elementFromPoint(r.left+r.width/2,r.top+r.height/2) === dot, "Usage overlaps footer " + state);
    dot.focus();
    check(!sign.querySelector(".pp-sign-tray:not([hidden])"), "Usage opened P-Sign tray");
  }
  flat.style.zoom = "1";
  const old = actions.__reactFiber$fixture.return;
  const live = { ...usage.props.usage, rate_limit: { primary_window: { ...weekly, used_percent: 93 } } };
  const alternate = { memoizedProps: { ...old.memoizedProps,
    usage: { props: { ...usage.props, usage: live } } } };
  old.alternate = alternate;
  alternate.return = { stateNode: {} };
  alternate.return.stateNode.current = alternate.return;
  window.dispatchEvent(new Event("focus"));
  await wait();
  check(meter().ariaLabel.includes("7%"), "Stale quota during download");
  limits.primary_window = { ...weekly, limit_window_seconds: 18000, used_percent: 30 };
  limits.secondary_window = { ...weekly, used_percent: 100 };
  await render("ready");
  check(meter().ariaLabel.includes("70%") && meter().ariaLabel.includes(" 0%"), "Quota windows mixed up");
  limits.secondary_window.reset_at = 1;
  await render("ready");
  check(!meter(), "Expired quota retained");
  limits.secondary_window = weekly;
  usage.props.currentAccount.id = "b";
  await render("ready");
  check(!meter(), "Quota retained across accounts");
  usage.props.currentAccount.id = "a";
  await render("ready", false);
  check(!meter(), "Rendered alongside native usage");
  flat.style.width = "230px";
  await render("ready");
  check(!meter(), "No space to show weekly usage");
  flat.style.width = "380px";
  await wait();
  check(meter(), "Usage did not return after resize");
  await render(null);
  check(!meter() && !intervals.size, "Usage timer or meter remained after update");
  await render("ready");
  check(meter() && intervals.size === 1, "Expected exactly one active quota timer");
}

async function checkTranscriptCost() {
  const turn = document.createElement("article");
  turn.setAttribute("data-virtualized-turn", "");
  let scans = 0;
  const track = node => {
    node.querySelector = function(selector) {
      scans++;
      return Element.prototype.querySelector.call(this, selector);
    };
  };
  track(turn);
  document.querySelector("main").append(turn);
  await Promise.resolve();
  const block = document.createElement("div");
  track(block);
  turn.append(block);
  await Promise.resolve();
  turn.remove();
  await Promise.resolve();
  check(scans === 0, "Shell observers scanned transcript content " + scans + " times");
}

async function checkSidebarSwitch() {
  const original = document.querySelector("aside[data-sidebar-navigation-root]");
  const replacement = document.createElement("aside");
  replacement.setAttribute("data-sidebar-navigation-root", "");
  replacement.innerHTML = `<section data-section="pinned" data-app-action-sidebar-section data-app-action-sidebar-section-heading="Pinned">
    <div data-sidebar-sticky-heading><h2>Pinned</h2></div>
    <div role="list"><div role="listitem"></div></div></section>`;
  const pin = document.querySelector("#mapped-pin");
  const row = pin.cloneNode(true);
  row.removeAttribute("id");
  row.removeAttribute("style");
  row.removeAttribute("data-prism-native-rank");
  row.removeAttribute("data-prism-accent");
  replacement.querySelector("[role=listitem]").append(row);
  const contextual = replacement.cloneNode(true);
  contextual.setAttribute("data-plugin-contextual-navigation", "");
  original.before(contextual);
  original.after(replacement);
  original.hidden = true;
  const settle = () => new Promise(resolve => setTimeout(resolve, 80));
  await settle();
  check(!contextual.querySelector(".prism-tools,[data-prism-native-rank]"), "Prism selected a contextual nav");
  check(!original.querySelector(".prism-tools,[data-prism-native-rank]"), "Prism retained the hidden sidebar");
  check(replacement.querySelector("[data-sidebar-sticky-heading] .prism-tools"), "Missing sticky Prism toolbar");
  check(row.style.getPropertyValue("--prism-native-color"), "Switched sidebar lost its color");
  replacement.firstElementChild.setAttribute("data-collapsed", "");
  window.__prismNativeSidebarV1.refreshNow();
  check(!replacement.querySelector(".prism-tools,[data-prism-native-rank]"), "Collapsed section kept Prism controls");
  original.hidden = false;
  replacement.remove();
  contextual.remove();
  await settle();
  check(original.querySelectorAll(".prism-tools").length === 1 && pin.hasAttribute("data-prism-native-rank"),
    "Prism did not reattach once to the original sidebar");
}

function checkPalettePlacement() {
  const fixture = document.createElement("section");
  fixture.setAttribute("data-app-action-sidebar-section", "");
  fixture.setAttribute("data-app-action-sidebar-section-heading", "Placement fixture");
  fixture.innerHTML = `
    <style>
      .placement-row {width:240px;border:solid transparent;border-width:3px 4px 1px 2px;box-sizing:border-box;white-space:nowrap}
      .placement-title {display:block;width:100%;padding:3px 0;border:0;text-align:start}
      .placement-actions {display:flex;gap:5px;position:absolute;inset-inline-end:8px;top:3px}
      .placement-actions button {width:20px;height:20px;padding:0}
      .placement-ignored {position:absolute;inset-inline-start:65px;top:2px;width:20px;height:20px}
      .placement-fixed {display:block;height:36px;text-align:start}
    </style>
    <div class="placement-row" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="placement">
      <div data-thread-title-trigger><button class="placement-title" data-interactive-row-button><span data-thread-title>Chat</span></button></div>
      <div class="placement-actions">
        <button data-interactive-row-button aria-label="Archive"></button>
        <button aria-label="More actions"></button>
      </div>
      <button class="placement-ignored sr-only" aria-label="Keyboard action"></button>
      <button class="placement-ignored" style="visibility:hidden" aria-label="Hidden action"></button>
    </div>
    <button class="placement-row placement-fixed" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="placement-fixed">
      <span data-thread-title>Chat</span>
    </button>`;
  document.querySelector("[data-sidebar-navigation-root]").append(fixture);
  window.__prismNativeSidebarV1.refreshNow();
  const row = fixture.querySelector("div.placement-row");
  const fixedRow = fixture.querySelector(".placement-fixed");
  const title = row.querySelector("[data-thread-title]");
  const actions = row.querySelector(".placement-actions");
  const hover = (target = row) => {
    target.querySelector("[data-thread-title]").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    return document.querySelector(".prism-dot");
  };
  function checkBounds(target, dot, rtl, dotZoom) {
    const box = dot.getBoundingClientRect();
    const bounds = target.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(target.querySelector("[data-thread-title]"));
    const text = range.getBoundingClientRect();
    check(!dot.hidden && Math.abs(box.width - 22 * dotZoom) < 0.1 && box.left >= bounds.left && box.right <= bounds.right &&
      box.top >= bounds.top && box.bottom <= bounds.bottom, "Prism dot escaped its row");
    check(Math.abs((box.top + box.bottom) / 2 - (bounds.top + bounds.bottom) / 2) < 0.1,
      "Prism dot was not vertically centered at zoom " + target.currentCSSZoom);
    check(rtl ? box.right <= text.left : box.left >= text.right, "Prism dot overlaps the visible title text");
    return box;
  }
  function checkActions(dot, rtl = false, zoom = 1) {
    check(dot.parentElement === row, "Expected a nested dot");
    const box = checkBounds(row, dot, rtl, zoom);
    const native = actions.getBoundingClientRect();
    const gap = rtl ? box.left - native.right : native.left - box.right;
    check(gap >= 6 * zoom - 0.1 && gap < 6 * zoom + 1.1,
      "Prism dot spacing from native actions was wrong at zoom " + zoom);
  }
  function checkTrailingGap(target, box, rtl, zoom) {
    const bounds = target.getBoundingClientRect();
    const gap = rtl ? box.left - bounds.left : bounds.right - box.right;
    check(gap >= 30 * zoom - 0.1 && gap < 30 * zoom + 1.1,
      "An action-free row did not keep its trailing clearance at zoom " + zoom);
  }
  for (const zoom of [1.25, 0.8]) {
    fixture.style.zoom = String(zoom);
    for (const direction of ["ltr", "rtl"]) {
      const rtl = direction === "rtl";
      row.dir = fixedRow.dir = direction;
      checkActions(hover(), rtl, zoom);
      actions.hidden = true;
      actions.style.display = "none";
      checkTrailingGap(row, checkBounds(row, hover(), rtl, zoom), rtl, zoom);
      actions.hidden = false;
      actions.style.removeProperty("display");
      const fixedDot = hover(fixedRow);
      check(!fixedRow.contains(fixedDot) && getComputedStyle(fixedDot).position === "fixed", "Expected a body-portal dot");
      checkTrailingGap(fixedRow, checkBounds(fixedRow, fixedDot, rtl, 1), rtl, zoom);
    }
    const dot = hover(fixedRow);
    const anchor = dot.getBoundingClientRect();
    dot.click();
    const panel = document.querySelector('.prism-pop:not([hidden])[role="dialog"]');
    const picker = panel.getBoundingClientRect();
    const expectedTop = anchor.bottom + 5 + picker.height <= innerHeight - 5
      ? anchor.bottom + 5 : Math.max(5, anchor.top - 5 - picker.height);
    check(panel.currentCSSZoom === 1 && picker.left >= 5 && picker.right <= innerWidth - 5 &&
      Math.abs(picker.top - expectedTop) < 1, "Picker escaped the viewport or missed its zoomed row anchor");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  }
  fixture.style.removeProperty("zoom");
  row.dir = "ltr";
  checkActions(hover());
  row.dir = "rtl";
  checkActions(hover(), true);
  row.dir = "ltr";
  row.style.width = "120px";
  checkActions(hover());
  actions.hidden = true;
  actions.style.display = "none";
  checkTrailingGap(row, checkBounds(row, hover(), false, 1), false, 1);
  row.style.width = "92px";
  title.textContent = "A long title";
  const narrowDot = hover();
  check(narrowDot.hidden && !narrowDot.getClientRects().length, "The dot should yield to text when it cannot fit");
  title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", altKey: true, bubbles: true }));
  check(document.querySelector('.prism-pop:not([hidden])[role="dialog"]'), "The narrow row lost keyboard access to the color picker");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  fixture.remove();
}

async function checkMixedPrismRows() {
  const aside = document.querySelector("[data-sidebar-navigation-root]");
  const fixture = document.createElement("aside");
  fixture.dataset.sidebarNavigationRoot = "";
  const nativeRow = (id, host, extra = "") => `<div data-app-action-sidebar-thread-row
    data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-host-id="${host}"
    data-app-action-sidebar-thread-id="local:${id}" ${extra}>Fixture chat</div>`;
  const pinned = 'data-app-action-sidebar-thread-pinned="true"';
  fixture.innerHTML = `
    <section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Pinned">
      <h2>Pinned</h2><div role="list">
        <div role="listitem">${nativeRow("shared", "local", pinned + ' id="mixed-local"')}</div>
        <div role="listitem">${nativeRow("shared", "ssh:work", pinned + ' id="mixed-remote"')}</div>
        <div role="listitem"><div id="mixed-cloud" data-sidebar-archive-chatgpt-id="cloud">Cloud</div></div>
        <div role="listitem">${nativeRow("unassigned", "local", pinned + ' id="mixed-unassigned"')}</div>
      </div>
    </section>
    <section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Projects">
      <div data-app-action-sidebar-project-list-id="local-project">
        ${nativeRow("shared", "local")}${nativeRow("unassigned", "local")}
      </div>
    </section>
    <section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Recent">
      ${nativeRow("recent", "local", 'id="mixed-recent"')}
    </section>`;
  aside.replaceWith(fixture);
  const remote = "codex:thread:ssh%3Awork:shared";
  const cloud = "chatgpt:conversation:cloud";
  const recent = "codex:thread:local:recent";
  const remoteProject = "remote:ssh%3Awork:project";
  const cloudProject = "chatgpt:project:project";
  const edits = [];
  let requestedRecent = false;
  const preferences = { mode: "project", order: [], colors: {
    "project:local-project": "#89ABCD", ["project:" + remoteProject]: "#F2AA83", ["project:" + cloudProject]: "#82C991"
  }, threadColorModes: { "codex:thread:local:shared": "project", [remote]: "project", [cloud]: "project", [recent]: "project" } };
  const effects = createWindowEffects({
    prismService: {
      on: () => () => {},
      invoke(method, { operation, visibleThreadKeys }) {
        requestedRecent ||= visibleThreadKeys.includes(recent);
        if (method === "update") {
          edits.push(operation.key);
          preferences.colors[operation.key] = operation.value;
        }
        return {
          account: "mixed", preferences, language: "en",
          projects: [{ id: "local-project", name: "Local" }, { id: remoteProject, name: "Remote" },
            { id: cloudProject, name: "Cloud" }],
          threads: [{ id: "shared", hostId: "local", nativeIndex: 1 },
            { id: "shared", hostId: "ssh:work", projectId: remoteProject, nativeIndex: 2 },
            { id: "cloud", kind: "chatgpt", projectId: cloudProject, nativeIndex: 3 },
            { id: "unassigned", hostId: "local", projectId: null, nativeIndex: 4 }],
          threadProjects: { [remote]: remoteProject, [cloud]: cloudProject, "codex:thread:local:unassigned": null,
            ...(requestedRecent ? { [recent]: "local-project" } : {}) },
        };
      },
    },
  });
  try {
    const result = effects.apply({ enabled: true, packages: [{ id: "prism" }] });
    check(result.mounted.includes("prism"), "Mixed-host fixture failed to mount");
    await new Promise(resolve => setTimeout(resolve, 460));
    const color = id => document.getElementById(id).style.getPropertyValue("--prism-native-color");
    check(requestedRecent && color("mixed-recent") === "#89ABCD", "A visible recent row lost its inherited project color");
    check(color("mixed-local") === "#89ABCD" && color("mixed-remote") === "#F2AA83" &&
      color("mixed-cloud") === "#82C991", "Host identity and DOM project fallback did not agree");
    check(!color("mixed-unassigned") && [...fixture.querySelectorAll(".prism-group-toggle span")]
      .some(label => label.textContent === "未归属项目"),
      "Explicitly unassigned membership was overridden by a duplicate project row");
    for (const [id, key] of [["mixed-remote", remote], ["mixed-cloud", cloud]]) {
      document.getElementById(id).dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      const dot = document.querySelector(".prism-dot:not([hidden])");
      check(dot, "Missing picker for " + id);
      dot.click();
      document.querySelector(".prism-pop:not([hidden]) .prism-swatches button[data-color]").click();
      await new Promise(resolve => setTimeout(resolve, 30));
      check(edits.at(-1) === key, "Wrong preference key for " + id);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    }
  } finally {
    effects.close();
    fixture.replaceWith(aside);
  }
}

async function run() {
  document.documentElement.lang = "zh-CN";
  const pinnedClient = "client-new-thread:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const fallbackClient = "client-new-thread:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const flyingClient = "client-new-thread:cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  document.body.innerHTML = `<style>
      [data-app-action-sidebar-thread-row],[data-app-action-sidebar-project-row] { min-height: 26px; }
      nav[data-app-navigation-rail] { position: fixed; left: 8px; bottom: 4px; width: 36px; }
      aside[data-sidebar-navigation-root] { margin-left: 52px; }
      .rail-stack { display: flex; flex-direction: column; gap: 8px; }
      .rail-stack button { display: grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; }
      .rail-stack span { display: inline-flex; }
    </style>
    <nav data-app-navigation-rail><div><div class="rail-stack">
      <div class="rail-stack"><button aria-haspopup="menu">Usage</button></div>
      <div><button aria-haspopup="menu">Profile</button></div>
    </div></div></nav>
    <div id="app-shell"><aside data-sidebar-navigation-root><section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Recents">
      <div data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="sample" data-app-action-sidebar-thread-kind="local">Sample chat</div>
    </section><section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Pinned">
      <h2>Pinned</h2><div role="list">
        <div role="listitem"><div id="mapped-pin" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="local:${pinnedClient}" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-pinned="true">First pin</div></div>
        <div role="listitem"><div id="unmapped-pin" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="local:${fallbackClient}" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-pinned="true">Second pin</div></div>
      </div>
    </section><section id="flying" data-app-action-sidebar-section data-app-action-sidebar-section-heading="Flying">
      <div id="flying-chat" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="local:${flyingClient}" data-app-action-sidebar-thread-kind="local" data-app-action-sidebar-thread-pinned="false">Flying chat</div>
      <div id="flying-project" data-app-action-sidebar-project-row data-app-action-sidebar-project-id="codex:project:d0b14761">Flying project</div>
    </section></aside><main></main></div>`;
  const storageKey = "codex-tweaks:codex-custom-background:v1";
  const pixel = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  const favorite = { kind: "local", dataUrl: pixel, file: "a".repeat(64) + ".gif" };
  localStorage.setItem(storageKey, JSON.stringify({
    kind: "alcy", finalUrl: "https://t.alcy.cc/pic/pc/first.webp", favorites: [favorite],
  }));
  let requests = 0;
  const flyingThreadKey = "codex:thread:local:01a202f7";
  const flyingProjectKey = "project:d0b14761";
  const pinnedKey = "codex:thread:local:pin-one";
  const fallbackKey = "codex:thread:local:" + fallbackClient;
  const lateClient = "client-new-thread:dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const unresolvedClient = "client-new-thread:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const lateKey = "codex:thread:local:pin-late";
  const noDatabaseKey = "codex:thread:local:pin-no-db";
  const unresolvedKey = "codex:thread:local:" + unresolvedClient;
  const preferences = { mode: "project", colors: { "codex:thread:local:sample": "#FF79A9",
    [pinnedKey]: "#5E5EFF", [fallbackKey]: "#A86422", [flyingProjectKey]: "#118ACC",
    "project:beak-id": "#39856D", [unresolvedKey]: "#8844BB" },
    threadColorModes: { [flyingThreadKey]: "project" }, order: [], recentColors: ["#118ACC"],
    presetColors: Array.from({ length: 16 }, (_, i) => "#" + (0x559900 + i).toString(16)) };
  const threads = [{ id: "pin-one", projectId: "beak-id", nativeIndex: 1 },
    { id: fallbackClient, projectId: "field-notes", nativeIndex: 2 },
    { id: "pin-no-db", projectId: null, nativeIndex: 3, pending: true }];
  const clientBindings = { [pinnedClient]: "pin-one", ["local:" + flyingClient]: "01a202f7" };
  const threadProjects = { [pinnedKey]: "beak-id", [flyingThreadKey]: "d0b14761" };
  let snapshotReads = 0;
  const edits = [];
  const addSheet = (css) => {
    const sheet = document.createElement("style");
    sheet.textContent = css;
    document.head.append(sheet);
    return sheet;
  };
  const legacySheets = [
    addSheet("@supports (position-anchor: --packpier-profile) { .packpier-p-sign { position-anchor: --packpier-profile; transform: translate(-50%, -50%); } }"),
    addSheet(".prism-tools { visibility: hidden; }"),
    addSheet("[data-packpier-cbgp-wallpaper] { visibility: hidden; }"),
  ];
  const nativeSheet = addSheet('/* .prism- is only mentioned in a comment */ aside { --fixture-label: ".packpier-p-sign"; }');
  const effects = createWindowEffects({
    prismService: {
      on: () => () => {},
      invoke: async (method, { operation } = {}) => {
        if (method === "update") {
          edits.push(operation);
          const { key, value, source } = operation;
          if (value) {
            preferences.colors[key] = value;
            preferences.recentColors = [value, ...preferences.recentColors.filter(c => c !== value)].slice(0, 6);
          } else delete preferences.colors[key];
          if (source) preferences.threadColorModes[key] = source;
          else delete preferences.threadColorModes[key];
        } else if (method === "snapshot") snapshotReads++;
        return { account: "test", projects: [{ id: "beak-id", name: "beak" }, { id: "field-notes", name: "Field Notes" }],
          language: "en", preferences, threads, clientBindings, threadProjects,
          customSections: [{ id: "flying", name: "Flying", threadKeys: [flyingThreadKey],
            projectKeys: ["codex:project:d0b14761"] }] };
      },
    },
    backgroundService: {
      invoke: async method => {
        if (method === "network.request") {
          requests++;
          return { ok: true, finalUrl: "https://t.alcy.cc/pic/pc/next.webp" };
        }
        if (method === "image.read") throw Error("Fixture has no disk cache");
        throw Error("Unexpected image operation: " + method);
      },
    },
    settingsSections: {
      register(section) {
        let detach;
        return {
          open() { detach = section.mount(document.querySelector("main")); },
          unregister() { detach?.(); },
        };
      },
    },
  });
  check(legacySheets.every(sheet => !sheet.isConnected) && nativeSheet.isConnected,
    "Runtime startup should remove only identifiable legacy plugin styles");
  const markedOrphan = addSheet(".packpier-p-sign { transform: translate(-50%, -50%); }");
  markedOrphan.dataset.packpierStyle = "p-sign";
  const state = window.fixtureState;
  const rail = document.querySelector("nav[data-app-navigation-rail]");
  const originalRailRects = nativeRailRects(rail);
  const result = effects.apply(state);
  check(result.mounted.join() === "p-sign,prism,custom-background", JSON.stringify(result));
  check(!markedOrphan.isConnected && document.querySelectorAll('style[data-packpier-style="p-sign"]').length === 1,
    "P-Sign mount did not replace the previously marked style");
  await new Promise(resolve => setTimeout(resolve, 100));
  check(document.querySelectorAll('style[data-packpier-style="prism"]').length === 2 &&
    document.querySelectorAll('style[data-packpier-style="custom-background"]').length === 1, "A plugin style is missing its ID");
  const row = document.querySelector("[data-app-action-sidebar-thread-row]");
  check(row.style.getPropertyValue("--prism-native-color") === "#FF79A9", "Missing native row color");
  const flying = document.querySelector("#flying");
  const flyingChat = document.querySelector("#flying-chat");
  const flyingProject = document.querySelector("#flying-project");
  const tint = target => target.style.getPropertyValue("--prism-native-color");
  const pins = () => [...document.querySelectorAll("[data-prism-native-rank]")].map(pin => pin.getAttribute("data-prism-native-rank")).join(",");
  const pinOrder = pins();
  check(pinOrder === "01,02" && document.querySelector(".prism-tools"), "Pinned rank or toolbar missing");
  const mappedPin = document.querySelector("#mapped-pin");
  const unmappedPin = document.querySelector("#unmapped-pin");
  const beak = document.querySelector('[data-prism-group-project="beak-id"]');
  const orderOf = row => Number(row.closest("[role=listitem]").style.getPropertyValue("--prism-order"));
  check(beak?.textContent === "beak1" && orderOf(mappedPin) === Number(beak.style.order) + 3,
    "Mapped pinned row did not join beak");
  check(unmappedPin.style.getPropertyValue("--prism-native-color") === "#A86422" &&
    orderOf(unmappedPin) > orderOf(mappedPin) && !unmappedPin.hasAttribute("data-prism-native-filtered"),
    "Unmapped pinned row did not keep fallback behavior");
  check(tint(mappedPin) === "#5E5EFF", "Real pinned key did not pick up the saved color");
  check(tint(flyingChat) === "#118ACC" && tint(flyingProject) === "#118ACC", "Flying inheritance missing");
  check(!flyingChat.hasAttribute("data-prism-native-rank"), "Custom row entered Pinned ranking");
  function openPalette(target) {
    target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const palette = document.querySelector(".prism-dot:not([hidden])");
    check(palette, "No palette on " + target.textContent);
    palette.click();
    const panel = document.querySelector(".prism-pop:not([hidden])");
    check(panel, "Palette did not open");
    return panel;
  }
  const swatch = (panel) => panel.querySelector(".prism-swatches button[data-color]");
  for (const [target, key] of [[mappedPin, pinnedKey], [flyingChat, flyingThreadKey], [flyingProject, flyingProjectKey]]) {
    const panel = openPalette(target);
    const firstSwatch = swatch(panel);
    check(firstSwatch, "No swatches on " + key);
    const recent = color => panel.querySelector(`.prism-chips button[data-color="${color}"]`);
    if (target === flyingChat) {
      const inherited = recent("#118ACC");
      check(inherited.getAttribute("aria-pressed") === "false", "Inherited color was marked as explicit");
      inherited.click();
      await new Promise(resolve => setTimeout(resolve, 30));
      check(edits.at(-1)?.value === "#118ACC", "Choosing the inherited color should make it explicit");
    }
    const color = firstSwatch.dataset.color;
    firstSwatch.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    check(edits.at(-1)?.key === key && tint(target) === color &&
      [firstSwatch, recent(color)].every(b => b.getAttribute("aria-pressed") === "true"), "Color edit not applied to " + key);
    firstSwatch.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    check(edits.at(-1)?.key === key && edits.at(-1).value === null &&
      edits.at(-1).source === (target === flyingProject ? undefined : "default") &&
      !tint(target) && !panel.hidden && !panel.querySelector('.prism-swatch[aria-pressed="true"]') &&
      panel.querySelector(".prism-color-sources button:last-child").getAttribute("aria-pressed") === "true",
      "Clicking the checked swatch did not restore default for " + key);
    recent(color).click();
    recent(color).click();
    await new Promise(resolve => setTimeout(resolve, 30));
    check(edits.at(-2)?.value === color && edits.at(-1)?.value === null && !tint(target),
      "Rapid recent swatch toggle did not clear " + key);
    firstSwatch.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    check(tint(target) === color, "Could not reselect color for " + key);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  }
  flying.setAttribute("data-app-action-sidebar-section-collapsed", "true");
  window.__prismNativeSidebarV1.refreshNow();
  check(!tint(flyingChat) && !tint(flyingProject) && pins() === pinOrder, "Collapsed Flying affected Pinned");
  flying.removeAttribute("data-app-action-sidebar-section-collapsed");
  window.__prismNativeSidebarV1.refreshNow();
  check(tint(flyingChat) === preferences.colors[flyingThreadKey] &&
    tint(flyingProject) === preferences.colors[flyingProjectKey] && pins() === pinOrder, "Flying did not restore after reopening");

  const list = mappedPin.closest("[role=list]");
  const addPin = (id) => {
    const item = document.createElement("div");
    item.setAttribute("role", "listitem");
    const pin = document.createElement("div");
    pin.setAttribute("data-app-action-sidebar-thread-row", "");
    pin.setAttribute("data-app-action-sidebar-thread-id", "local:" + id);
    pin.setAttribute("data-app-action-sidebar-thread-kind", "local");
    pin.setAttribute("data-app-action-sidebar-thread-pinned", "true");
    pin.textContent = "New pin";
    item.append(pin);
    return item;
  };
  const late = addPin(lateClient);
  const unresolved = addPin(unresolvedClient);
  const noDatabaseRow = addPin("pin-no-db");
  list.insertBefore(late, unmappedPin.parentElement);
  list.insertBefore(unresolved, unmappedPin.parentElement);
  list.insertBefore(noDatabaseRow, unmappedPin.parentElement);
  const stillNative = (item) => item.parentElement === list && !item.hasAttribute("data-prism-item") &&
    !item.style.getPropertyValue("--prism-order") && !item.firstElementChild.hasAttribute("data-prism-native-rank") &&
    !tint(item.firstElementChild);
  const placements = new Set();
  let sawUngrouped = false;
  const observer = new MutationObserver(() => {
    sawUngrouped ||= [...list.querySelectorAll(".prism-group-toggle span")]
      .some(title => ["No project", "未归属项目"].includes(title.textContent));
    if (late.hasAttribute("data-prism-item")) placements.add(late.style.getPropertyValue("--prism-order"));
  });
  observer.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-prism-item"] });
  const beforePinReads = snapshotReads;
  window.__prismNativeSidebarV1.refreshNow();
  check(stillNative(late) && stillNative(unresolved) && stillNative(noDatabaseRow) && late.nextElementSibling === unresolved &&
    unresolved.nextElementSibling === noDatabaseRow && noDatabaseRow.nextElementSibling === unmappedPin.parentElement &&
    beak.textContent === "beak1", "A pending pin left its native position");
  const pendingEdits = edits.length;
  const waitingPanel = openPalette(late.firstElementChild);
  swatch(waitingPanel).click();
  check(edits.length === pendingEdits && !waitingPanel.hidden &&
    document.querySelector(".prism-error:not([hidden])")?.textContent === "会话同步中，请稍后重试",
    "Unbound pin should keep its palette open and show the syncing notice without an update");
  await new Promise(resolve => setTimeout(resolve, 340));
  check(snapshotReads === beforePinReads + 1 && stillNative(late) && stillNative(unresolved) && !sawUngrouped,
    "The first stale snapshot moved a pending pin");
  check(edits.length === pendingEdits, "An unbound pin sent an asynchronous update");
  clientBindings[lateClient] = "pin-late";
  threads.push({ id: "pin-late", projectId: "beak-id", nativeIndex: 2, pending: true },
    { id: unresolvedClient, projectId: null, nativeIndex: 4, pending: true });
  threads[1].nativeIndex = 3;
  threads[2].nativeIndex = 5;
  preferences.threadColorModes[lateKey] = "project";
  await new Promise(resolve => setTimeout(resolve, 470));
  observer.disconnect();
  check(snapshotReads === beforePinReads + 2 && !sawUngrouped && stillNative(unresolved) && placements.size === 1 &&
    [...placements][0] === String(Number(beak.style.order) + 6) && beak.textContent === "beak2",
    "A delayed binding did not join beak once or an unresolved pin left its native position");
  check(late.firstElementChild.getAttribute("data-prism-native-rank") === "02" &&
    tint(late.firstElementChild) === "#39856D" && pins() === "01,02,03", "Resolved pin rank or inherited color is wrong");
  check(!waitingPanel.hidden, "Syncing closed the open color picker");
  swatch(waitingPanel).click();
  await new Promise(resolve => setTimeout(resolve, 30));
  check(edits.length === pendingEdits + 1 && edits.at(-1)?.key === lateKey && tint(late.firstElementChild) === edits.at(-1)?.value,
    "Retrying from an open picker must use the newly bound ID");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  swatch(openPalette(noDatabaseRow.firstElementChild)).click();
  await new Promise(resolve => setTimeout(resolve, 30));
  check(edits.at(-1)?.key === noDatabaseKey && tint(noDatabaseRow.firstElementChild) === edits.at(-1)?.value &&
    !noDatabaseRow.hasAttribute("data-prism-item") && pins() === "01,02,03", "A real pin without a database row could not change color in place");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  // A modal makes the app inaccessible to input without hiding the painted sidebar.
  const sidebar = mappedPin.closest("[data-sidebar-navigation-root]");
  const keeper = window.__prismNativeSidebarV1;
  const kept = [mappedPin, flyingChat, flyingProject, row];
  const colorsBefore = kept.map(tint);
  const beforeDelete = edits.length;
  const modal = document.createElement("div");
  modal.setAttribute("role", "alertdialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = "<button>Cancel</button><button>Delete</button>";
  const settle = () => new Promise(resolve => setTimeout(resolve, 80));
  const unchanged = phase => check(window.__prismNativeSidebarV1 === keeper &&
    kept.every((r, i) => colorsBefore[i] && tint(r) === colorsBefore[i]) &&
    sidebar.querySelectorAll(".prism-tools").length === 1 && pins() === "01,02,03" &&
    edits.length === beforeDelete, "Delete dialog lost Prism decorations: " + phase);
  for (const [container, attr] of [[sidebar.parentElement, "aria-hidden"], [sidebar, "inert"]]) {
    const activePicker = openPalette(flyingChat);
    document.body.append(modal);
    container.setAttribute(attr, "true");
    await settle();
    unchanged(attr);
    check(activePicker.hidden && !document.querySelector(".prism-dot:not([hidden])"),
      "A blocked sidebar kept its floating color controls");
    if (attr === "inert") noDatabaseRow.remove();
    keeper.refreshNow();
    unchanged("repaint " + attr);
    container.removeAttribute(attr);
    modal.remove();
    await settle();
    unchanged("close " + attr);
  }
  await checkTranscriptCost();
  // Flush any queued animation before measuring replacements. Headless
  // virtual time advances timers without guaranteeing a compositor frame.
  keeper.refreshNow();
  await new Promise(resolve => setTimeout(resolve, 600));
  const nativeFrame = window.requestAnimationFrame;
  const nativeCancel = window.cancelAnimationFrame;
  try {
    window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 1);
    window.cancelAnimationFrame = id => clearTimeout(id);
    let reads = 0;
    mappedPin.getClientRects = function() {
      reads++;
      return Element.prototype.getClientRects.call(this);
    };
    const indicator = document.createElement("span");
    flyingChat.append(indicator);
    await settle();
    indicator.hidden = true;
    indicator.remove();
    await settle();
    check(reads === 0, "A local chat status change forced a full layout");
    const replacement = flyingChat.cloneNode(false);
    replacement.removeAttribute("style");
    replacement.removeAttribute("data-prism-accent");
    replacement.removeAttribute("data-prism-chat");
    replacement.textContent = "Refreshed chat";
    const beforeSwap = snapshotReads;
    const originalTint = tint(flyingChat);
    flyingChat.replaceWith(replacement);
    await settle();
    check(originalTint && tint(replacement) === originalTint && !tint(flyingChat) &&
      !reads && beforeSwap === snapshotReads, "Replacing a chat rescanned the sidebar or lost its color");
    replacement.replaceWith(flyingChat);
    await settle();
    check(!reads && tint(flyingChat) === originalTint, "Returning chat failed incremental paint");
    delete mappedPin.getClientRects;
    replacement.setAttribute("data-app-action-sidebar-thread-id", "local:sample");
    flyingChat.replaceWith(replacement);
    await settle();
    check(tint(replacement) === tint(row) && tint(replacement) !== originalTint, "Reused list slot kept a stale tint");
    replacement.replaceWith(flyingChat);
    await settle();
  } finally {
    window.requestAnimationFrame = nativeFrame;
    window.cancelAnimationFrame = nativeCancel;
  }
  unchanged("status change");
  checkPalettePlacement();
  await checkSidebarSwitch();

  const wallpaper = document.querySelector("[data-packpier-cbgp-wallpaper]");
  check(!wallpaper.hidden && wallpaper.style.cssText.includes("first.webp"), "Missing wallpaper");
  const sign = document.querySelector(".packpier-p-sign");
  check(getComputedStyle(sign).display !== "none", "P-Sign hidden");
  await checkPSignUpdateButton(rail, sign, originalRailRects);
  sign.dispatchEvent(new Event("pointerenter"));
  const [image, settings] = sign.querySelectorAll('[role="toolbar"] button');
  check(!image.closest("[hidden]"), "Hover tray hidden");
  image.click();
  check(requests === 1, "Image button did not request a fresh background");
  settings.click();
  check(document.querySelector("main").textContent.includes("收藏"), "Settings did not open");
  document.querySelector("main .ct-cbgp-history-card").click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(wallpaper.style.getPropertyValue("--ct-cbgp-bg-image").includes(pixel), "Favorite did not become wallpaper");
  effects.apply(state);
  check(sign === document.querySelector(".packpier-p-sign"), "Unexpected remount");
  const nativeRectsBeforeStop = nativeRailRects(rail);
  const withoutSign = effects.apply({ ...state, packages: state.packages.filter(p => p.id !== "p-sign") });
  check(withoutSign.mounted.join() === "prism,custom-background" && !sign.isConnected, "P-Sign did not stop independently");
  check(!document.querySelector('style[data-packpier-style="p-sign"]'), "Disabling P-Sign left its style mounted");
  check(nativeRailRects(rail) === nativeRectsBeforeStop, "Stopping P-Sign changed native button coordinates");
  check(row.style.getPropertyValue("--prism-native-color") === "#FF79A9" &&
    !wallpaper.hidden && wallpaper.isConnected, "Stopping P-Sign affected Prism or the wallpaper");
  check(JSON.parse(localStorage.getItem(storageKey)).favorites[0].file === favorite.file, "Stopping P-Sign lost a favorite");
  check(effects.apply(state).mounted.join() === "p-sign,prism,custom-background" &&
    wallpaper.isConnected && document.querySelector(".packpier-p-sign"), "Enabling P-Sign remounted other effects");
  effects.apply({ ...state, enabled: false });
  check(!document.querySelector(".packpier-p-sign,[data-packpier-cbgp-wallpaper],[data-prism-accent]"), "Effects leaked");
  check(JSON.parse(localStorage.getItem(storageKey)).favorites[0].file === favorite.file, "Favorite lost");
  check(effects.apply(state).mounted.length === 3, "Re-enable failed");
  effects.close();
  check(document.querySelectorAll("[data-packpier-plugin]").length === 0, "Plugin elements survived shutdown");
  check(!document.querySelector("style[data-packpier-style]") && nativeSheet.isConnected,
    "Shutdown must remove current plugin styles and keep native styles");
  nativeSheet.remove();
  check(![...document.querySelectorAll("[style]")].some(el => el.style.getPropertyValue("--prism-native-color")),
    "Prism row colors survived shutdown");
  await checkSignWithoutRail(effects, rail);
  await checkFlatSidebar(rail);
  await checkMixedPrismRows();
  await checkTransparentWindow(effects, storageKey);
  const host = globalThis.__PACKPIER__;
  const navState = { enabled: true, packages: [{id:"p-sign"}, {id:"custom-background"}] };
  const many = Array.from({length: 64}, (_, i) => ({
    kind: "url", url: "https://example.invalid/wallpaper-" + i + ".png", updatedAt: i + 1,
    file: i.toString(16).padStart(64, "0") + ".png",
  }));
  const stored = JSON.parse(localStorage.getItem(storageKey));
  localStorage.setItem(storageKey, JSON.stringify({...stored, favorites: many}));
  const before = getComputedStyle(document.documentElement).position;
  const keys = new Set();
  const add = document.addEventListener;
  const remove = document.removeEventListener;
  document.addEventListener = function(type, fn, options) {
    if (type === "keydown") keys.add(fn);
    return add.call(this, type, fn, options);
  };
  document.removeEventListener = function(type, fn, options) {
    if (type === "keydown") keys.delete(fn);
    return remove.call(this, type, fn, options);
  };
  try {
    for (let i = 0; i < 2; i++) {
      host.apply(navState);
      const sheet = document.querySelector("[data-packpier-settings-overlay]");
      check(sheet?.hidden && getComputedStyle(sheet).display === "none", "Inactive settings sheet intercepted the page");
      const anchor = document.querySelector(".packpier-p-sign");
      anchor.dispatchEvent(new Event("pointerenter"));
      anchor.querySelectorAll('[role="toolbar"] button')[1].click();
      check(!sheet.hidden && getComputedStyle(sheet).display === "grid", "Settings did not open in production sheet");
      check(getComputedStyle(document.documentElement).position === before, "Settings displaced root");
      document.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"}));
      check(sheet.hidden, "Escape did not close settings");
      await checkTranscriptCost();
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.innerHTML = '<style>.bg-secondary-ghost-hover{background-color:rgb(51,52,53)}</style><nav><div data-settings-nav-scroll-container><input aria-label="Search settings"><button class="sidebar-item bg-secondary-ghost-hover" aria-label="Profile">Profile</button><button data-settings-panel-slug="appearance">外观</button><button class="bg-secondary-ghost-hover" aria-current="page" data-settings-panel-slug="voice">语音</button></div></nav><div data-settings-panel><div>Native page</div></div>';
      const delayed = dialog.querySelector('[data-settings-panel-slug="appearance"]');
      delayed.removeAttribute("data-settings-panel-slug");
      document.body.append(dialog);
      await Promise.resolve();
      delayed.dataset.settingsPanelSlug = "appearance";
      await Promise.resolve();
      const appearance = dialog.querySelector('[data-settings-panel-slug="appearance"]');
      const item = appearance.nextElementSibling;
      const native = dialog.querySelector("[data-settings-panel]").firstElementChild;
      check(item.matches("[data-packpier-background-nav]") && item.textContent === "自定义背景", "Missing App settings entry");
      item.click();
      const voice = dialog.querySelector('[data-settings-panel-slug="voice"]');
      check(dialog.querySelectorAll('nav [aria-current="page"]').length === 1 && item.getAttribute("aria-current") === "page" &&
        voice.hasAttribute("data-packpier-background-suppressed") && getComputedStyle(voice).backgroundColor === "rgba(0, 0, 0, 0)" &&
        getComputedStyle(voice.parentElement).display !== "none", "The previous native selection is still active or navigation is hidden");
      dialog.querySelector("input").click();
      check(item.hasAttribute("aria-current"), "Search closed the inline settings despite no route change");
      const firstPaintTiles = dialog.querySelectorAll('[data-slot="favorites-grid"] .ct-cbgp-tile').length;
      check(firstPaintTiles > 0 && firstPaintTiles <= 8, "Thumbnail work blocked first paint: " + firstPaintTiles);
      check(native.parentNode.querySelector("[data-packpier-background-pane]")?.textContent.includes("收藏"), "Missing embedded background pane");
      check(sheet.hidden && getComputedStyle(native).display === "none", "Incorrect pane layering");
      if (i === 0) checkHistoryMenuZoom(dialog);
      dialog.querySelector('[data-settings-panel-slug="voice"]').click();
      check(getComputedStyle(native).display !== "none" && !dialog.querySelector("[data-packpier-background-pane]") &&
        voice.getAttribute("aria-current") === "page" && getComputedStyle(voice).backgroundColor === "rgb(51, 52, 53)" &&
        !dialog.querySelector("[data-packpier-background-active]"), "Native tab did not recover");
      appearance.after(appearance.cloneNode(true));
      appearance.remove();
      await Promise.resolve();
      check(dialog.querySelectorAll("[data-packpier-background-nav]").length === 1, "Duplicate nav item after rerender");
      const profile = dialog.querySelector('button[aria-label="Profile"]');
      voice.removeAttribute("aria-current");
      profile.setAttribute("aria-current", "page");
      item.click();
      check(!profile.hasAttribute("aria-current") && profile.hasAttribute("data-packpier-background-suppressed"),
        "Navigation rows without a panel slug must also relinquish selection");
      dialog.hidden = true;
      await Promise.resolve();
      check(!dialog.querySelector("[data-packpier-background-pane]") && profile.getAttribute("aria-current") === "page",
        "A closed but still mounted dialog retained the custom pane");
      dialog.hidden = false;
      await Promise.resolve();
      item.click();
      dialog.remove();
      await Promise.resolve();
      check(!dialog.querySelector("[data-packpier-background-pane]"), "Detached settings pane leaked");
      host.close();
      check(!sheet.isConnected && keys.size === 0, "Settings node or keyboard listener leaked");
    }
  } finally {
    document.addEventListener = add;
    document.removeEventListener = remove;
  }
}
run().then(() => document.body.textContent = "PACKPIER_EFFECTS_PASS").catch(error => {
  document.body.textContent = "PACKPIER_EFFECTS_FAIL " + error.stack;
});
