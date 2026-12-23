import "./style.css";
import { changedEvent, hoverActions } from "./hover-actions.js";
import { weeklyMeter } from "./weekly-usage.js";

const labels = {
  zh: ["插件快捷操作", "随机换一张", "打开自定义背景设置", "请先启用自定义背景", "选择内置图片后可换图"],
  en: ["Plugin shortcuts", "Randomize background", "Open custom background settings", "Enable Custom Background first", "Select built-in images to shuffle"],
  ja: ["プラグインの操作", "別の画像に切り替え", "背景設定を開く", "カスタム背景を有効にしてください", "内蔵画像を選ぶと切り替えられます"],
  ko: ["플러그인 바로가기", "다른 이미지로 변경", "사용자 지정 배경 설정 열기", "사용자 지정 배경을 먼저 켜세요", "기본 이미지를 선택하면 변경할 수 있어요"],
};

const railSelector = "[data-app-navigation-rail]";
const signSize = 36;

// The reorderable destinations scroll separately. Only the controls below
// that list belong to the footer. Older rails have no marked list.
function footer(rail) {
  let zone = rail.querySelector("[data-sidebar-nav-list].overflow-y-auto") ??
    rail.querySelector("[data-sidebar-nav-list]");
  while (zone && zone.parentElement !== rail) zone = zone.parentElement;
  const items = Array.from(rail.children);
  const slots = items.slice(zone ? items.indexOf(zone) + 1 : 0)
    .filter(item => {
      if (item.matches("style,script,[hidden]")) return false;
      const css = getComputedStyle(item);
      if (css.display === "none" || css.position === "absolute" || css.position === "fixed") return false;
      const rect = item.getBoundingClientRect();
      return css.display === "contents" || (css.visibility === "visible" && rect.width > 0 && rect.height > 0 &&
        rect.bottom > 0 && rect.top < innerHeight);
    });
  return zone ? slots : slots.slice(-1);
}

function firstLayoutRect(stack, sign) {
  let first;
  for (const item of stack.children) {
    if (sign.contains(item)) continue;
    const { display, visibility } = getComputedStyle(item);
    if (display === "none" || item.matches("[hidden]")) continue;
    const box = item.getBoundingClientRect();
    const inViewport = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight &&
      box.right > 0 && box.left < innerWidth;
    // Loading indicators can be non-interactive, faded, or marked aria-hidden while keeping their slot.
    const candidate = visibility === "visible" && inViewport ? box : firstLayoutRect(item, sign);
    if (candidate && (!first || candidate.top < first.top)) first = candidate;
  }
  return first;
}

// The wide sidebar has a scrolling nav and a separate horizontal footer.
// Only use a row with a flexible account area and a distinct action cluster.
function bottomRow(layout) {
  if (!layout) return null;
  const candidates = document.querySelectorAll("[data-sidebar-navigation-root]");
  for (const sidebar of candidates) {
    if (!layout.visible(sidebar)) continue;
    const bounds = sidebar.getBoundingClientRect();
    const nav = sidebar.querySelector(":scope > nav");
    const bottom = nav?.nextElementSibling ?? sidebar.querySelector(":scope > footer");
    if (!bottom || !layout.visible(bottom)) continue;
    for (const profile of bottom.querySelectorAll('button[aria-haspopup="menu"],[data-profile-label-with-subtitle]')) {
      if (!layout.visible(profile)) continue;
      for (let area = profile; area !== bottom; area = area.parentElement) {
        const row = area.parentElement;
        if (!layout.horizontal(row) || !(Number.parseFloat(getComputedStyle(area).flexGrow) > 0)) continue;
        const actions = row.lastElementChild;
        if (row.firstElementChild !== area || actions === area ||
            !actions.querySelector('button,[role="button"],[role="progressbar"],[aria-busy="true"]') ||
            !layout.visible(actions)) continue;
        const rect = row.getBoundingClientRect();
        const available = (rect.width - actions.getBoundingClientRect().width) / layout.zoom(row);
        if (Math.abs(bounds.bottom - rect.bottom) > rect.height || available < 132) continue;
        return { sidebar, bottom, row, actions, available };
      }
    }
  }
  return null;
}

function followRail(sign, onPosition, layout) {
  const home = sign.parentElement;
  const usage = weeklyMeter();
  let dock;
  let rail = null, stacks = [], queued = false, stopped = false;
  // While the rail is absent the observer also sees our own hidden attribute.
  // A self-triggering microtask would starve the task that mounts the rail.
  const changes = new MutationObserver(records => {
    if (records.some(record => !sign.contains(record.target))) schedule();
  });
  const sizes = new ResizeObserver(schedule);
  const visibilityAttributes = ["hidden", "inert", "style", "class", "aria-hidden", "aria-busy", "data-state",
    "disabled", "data-app-shell-sidebar-open", "data-sidebar-nav-list", "data-app-navigation-rail"];

  function observe(nextRail, nextStacks) {
    rail = nextRail;
    stacks = nextStacks;
    changes.disconnect();
    sizes.disconnect();
    if (!rail) {
      changes.observe(document.body, { childList: true, subtree: true, attributes: true,
        attributeFilter: ["hidden", "inert", "aria-hidden", "data-app-navigation-rail", "data-sidebar-navigation-root", "data-app-shell-sidebar-open"] });
      for (const node of document.querySelectorAll(railSelector + ",[data-sidebar-navigation-root]")) sizes.observe(node);
      return;
    }
    changes.observe(rail, { childList: true, subtree: true, attributes: true, attributeFilter: visibilityAttributes });
    for (let parent = rail.parentElement; parent; parent = parent.parentElement) {
      changes.observe(parent, { childList: true, attributes: true, attributeFilter: visibilityAttributes });
    }
    sizes.observe(rail);
    for (const stack of stacks) sizes.observe(stack);
  }

  function place() {
    const next = bottomRow(layout);
    if (next) {
      const changed = dock !== next.row || !stacks.includes(next.actions);
      if (changed || sign.parentElement !== next.row ||
          (sign.nextElementSibling !== next.actions && sign.nextElementSibling !== usage.meter)) {
        dock = next.row;
        sign.dataset.packpierDock = "footer";
        sign.style.removeProperty("left");
        sign.style.removeProperty("top");
        next.row.insertBefore(sign, next.actions);
        observe(next.bottom, [dock, next.actions]);
      }
      if (sign.hidden) sign.hidden = false;
      usage.sync(next);
      onPosition();
      return;
    }
    if (dock) {
      usage.clear();
      dock = null;
      delete sign.dataset.packpierDock;
      home.append(sign);
    }
    const rails = Array.from(document.querySelectorAll(railSelector));
    const nextRail = rails.find(node => {
      const rect = node.getBoundingClientRect();
      return !node.closest('[hidden],[inert],[aria-hidden="true"]') && rect.width && rect.height &&
        rect.right > 0 && rect.left < innerWidth && getComputedStyle(node).visibility === "visible";
    });
    const nextStacks = nextRail ? footer(nextRail) : [];
    if (rail !== nextRail || stacks.length !== nextStacks.length || stacks.some((s, i) => nextStacks[i] !== s))
      observe(nextRail, nextStacks);
    let first;
    for (const stack of stacks) {
      const direct = stack.matches('button,a,[role="button"],[role="progressbar"],[aria-busy="true"],[data-state="loading"]');
      const box = direct ? stack.getBoundingClientRect() : firstLayoutRect(stack, sign);
      if (box && (!first || box.top < first.top)) first = box;
    }
    // Below one icon-height there is nowhere to put P-Sign without covering the native button.
    const top = first && Math.max(0, first.top - signSize - 8);
    const left = first && Math.max(0, Math.min(first.left, innerWidth - signSize));
    // On short windows a reordered destination can fill the remaining gap.
    const occupied = first && Array.from(rail.querySelectorAll("[data-sidebar-nav-list] :is(button,a,[role=button])"))
      .some(item => {
        const box = item.getBoundingClientRect();
        return box.width && box.height && box.top < top + signSize && box.bottom > top &&
          box.left < left + signSize && box.right > left && getComputedStyle(item).visibility === "visible";
      });
    const hide = !first || first.top < signSize || innerWidth < signSize || Boolean(occupied);
    if (sign.hidden !== hide) sign.hidden = hide;
    if (!sign.hidden) {
      sign.style.left = left + "px";
      sign.style.top = top + "px";
    }
    onPosition();
  }
  function schedule() {
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (!stopped) place();
    });
  }

  window.addEventListener("resize", schedule);
  function railScroll(event) {
    if (rail?.contains(event.target)) schedule();
  }
  window.addEventListener("scroll", railScroll, true);
  window.addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", schedule);
  place();
  return () => {
    stopped = true;
    window.removeEventListener("focus", schedule);
    document.removeEventListener("visibilitychange", schedule);
    usage.clear();
    changes.disconnect();
    sizes.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", railScroll, true);
  };
}

export function activate({ root, onCleanup, layout }) {
  const text = labels[document.documentElement.lang.toLowerCase().split("-")[0]] || labels.en;
  const sign = document.createElement("div");
  sign.className = "packpier-p-sign";
  sign.hidden = true;
  sign.innerHTML = `<button type="button" class="pp-sign-anchor"></button>
    <div class="pp-sign-tray" hidden><div class="pp-sign-tools" role="toolbar">
      <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="16" cy="9" r="1" fill="currentColor" stroke="none"/><path d="m3 16 5.5-5 4 4 2.5-2 6 5"/></svg></button>
      <button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h7m4 0h5M13 5v4M4 12h3m4 0h9M9 10v4M4 17h9m4 0h3M15 15v4"/></svg></button>
    </div></div>`;
  const [anchor, shuffle, settings] = sign.querySelectorAll("button");
  const tray = sign.querySelector(".pp-sign-tray");
  const toolbar = sign.querySelector('[role="toolbar"]');
  anchor.setAttribute("aria-label", "Packpier · " + text[0]);
  toolbar.setAttribute("aria-label", text[0]);

  // Resolve the active instance on demand so reloading either plugin is safe.
  function target(button) {
    return document.querySelector(button === shuffle
      ? '[data-packpier-cbgp-random-trigger][data-action="random"]'
      : '[data-packpier-cbgp-quick-action][data-action="settings"]');
  }
  function sync(button) {
    const action = target(button);
    const ready = action && !action.disabled;
    const label = button === shuffle ? text[1] : text[2];
    button.setAttribute("aria-disabled", String(!ready));
    button.setAttribute("aria-label", label);
    button.dataset.tip = action || !target(settings) ? (action ? label : text[3]) : text[4];
    return ready ? action : null;
  }
  const extensions = hoverActions(toolbar, anchor);

  function fitTray() {
    const bounds = sign.getBoundingClientRect();
    const scale = layout?.zoom(sign) || 1;
    const maxHeight = Math.max(36, Math.floor(bounds.top / scale) - 10);
    // The docked tray is clipped by the sidebar, even in a wide window.
    const sidebar = sign.closest("[data-sidebar-navigation-root]")?.getBoundingClientRect();
    const left = (bounds.left - Math.max(0, sidebar?.left ?? 0)) / scale;
    const right = (Math.min(innerWidth, sidebar?.right ?? innerWidth) - bounds.right) / scale;
    const width = Math.floor(Math.max(left, right)) - 18;
    tray.toggleAttribute("data-tip-left", left > right);
    tray.style.setProperty("--pp-tip-width", Math.max(0, width) + "px");
    const overflow = toolbar.children.length * 34 + 6 > maxHeight;
    toolbar.classList.toggle("pp-sign-scroll", overflow);
    toolbar.style.maxHeight = overflow ? maxHeight + "px" : "";
    for (const button of toolbar.children) {
      let tip = button.querySelector(".pp-sign-tip");
      if (overflow || width < 96) {
        tip?.remove();
        button.title = button.dataset.tip;
        continue;
      }
      button.removeAttribute("title");
      if (!tip) {
        tip = document.createElement("span");
        tip.className = "pp-sign-tip";
        tip.setAttribute("aria-hidden", "true");
        button.append(tip);
      }
      if (tip.textContent !== button.dataset.tip) tip.textContent = button.dataset.tip;
    }
  }
  function refreshOpenTray() {
    if (tray.hidden) return;
    sync(shuffle);
    sync(settings);
    extensions.refresh();
    fitTray();
  }
  let timer;
  function show(open) {
    clearTimeout(timer);
    if (open === !tray.hidden) return;
    tray.hidden = !open;
    anchor.setAttribute("aria-expanded", String(open));
    if (open) {
      refreshOpenTray();
      document.addEventListener(changedEvent, refreshOpenTray);
    } else {
      document.removeEventListener(changedEvent, refreshOpenTray);
      extensions.clear();
    }
  }
  function closeLater() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!sign.matches(":hover") && !sign.matches(":focus-within")) show(false);
    }, 180);
  }
  for (const button of [shuffle, settings]) {
    button.addEventListener("click", () => {
      const action = sync(button);
      if (action) action.click();
    });
  }
  sign.addEventListener("pointerenter", () => show(true));
  sign.addEventListener("pointerleave", closeLater);
  sign.addEventListener("focusin", () => show(true));
  sign.addEventListener("focusout", closeLater);
  anchor.addEventListener("click", () => show(true));
  sign.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.stopPropagation(); anchor.focus(); show(false); }
  });
  anchor.setAttribute("aria-expanded", "false");
  root.append(sign);
  const stopFollowing = followRail(sign, () => {
    if (sign.hidden) show(false);
    else if (!tray.hidden) fitTray();
  }, layout);
  onCleanup(() => { stopFollowing(); show(false); sign.remove(); });
}
