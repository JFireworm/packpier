// The host renders the App settings group and its content as separate DOM surfaces.
const navSelector = "nav [data-settings-nav-scroll-container]";
const appearanceSelector = '[data-settings-panel-slug="appearance"]';
const panelSelector = "[data-settings-panel]";
const settingsItem = ":is([data-settings-panel-slug],button.sidebar-item,a.sidebar-item)";
const selectedItem = `${settingsItem}[aria-current="page"]:not([data-packpier-background-nav])`;
const identity = node => node.dataset.settingsPanelSlug ?? node.getAttribute("aria-label") ?? node.getAttribute("href");
const visible = node => !node.closest('[hidden],[aria-hidden="true"],[inert]') &&
  node.getClientRects().length && getComputedStyle(node).visibility === "visible";
const languageTitles = { zh: "自定义背景", en: "Custom background", ja: "カスタム背景", ko: "사용자 지정 배경" };

export function backgroundTitle() {
  const language = (document.documentElement.lang || navigator.language).split("-")[0];
  return languageTitles[language] || languageTitles.en;
}

export function registerBackgroundNavigation(section, closeSheet, openSheet) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.settingsPanelSlug = "packpier-custom-background";
  button.dataset.packpierBackgroundNav = "";
  button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="16" rx="3"/><circle cx="8" cy="9.5" r="1.5"/><path d="m3 17 5-4.5 3.5 3 3.5-4 6 6"/></svg><span></span>';
  const label = button.lastElementChild;
  let nav = null;
  let panel = null;
  let content = null;
  let detach = null;
  let previous = null;
  let previousIdentity = null;

  function releaseSelection() {
    if (!previous) return;
    previous.removeAttribute("data-packpier-background-suppressed");
    if (nav?.contains(previous) && identity(previous) === previousIdentity &&
        !previous.hasAttribute("aria-current") && !nav.querySelector(selectedItem)) {
      previous.setAttribute("aria-current", "page");
    }
    previous = previousIdentity = null;
  }

  function closeInline() {
    if (!panel) return;
    try { detach?.(); } finally {
      releaseSelection();
      nav?.removeAttribute("data-packpier-background-active");
      panel.removeAttribute("data-packpier-show-background");
      content?.remove();
      panel = content = detach = null;
      button.removeAttribute("aria-current");
    }
  }

  function nativeSelection(event) {
    const item = event.target.closest?.(settingsItem);
    if (item && item !== button) closeInline();
  }

  function suppress(item) {
    if (!item) return;
    previous = item;
    previousIdentity = identity(item);
    item.setAttribute("data-packpier-background-suppressed", "");
    item.removeAttribute("aria-current");
  }

  function openInline() {
    const dialog = nav?.closest('[role="dialog"],dialog');
    const nextPanel = [...(dialog || document).querySelectorAll(panelSelector)]
      .find(node => !node.contains(nav) && visible(node));
    if (!button.isConnected || !visible(button) || !nextPanel) return false;
    if (content?.parentElement === nextPanel) return true;
    closeInline();
    closeSheet();
    panel = nextPanel;
    content = document.createElement("section");
    content.dataset.packpierBackgroundPane = "";
    content.setAttribute("aria-label", backgroundTitle());
    panel.dataset.packpierShowBackground = "";
    panel.append(content);
    try { detach = section.mount(content); } catch (error) { closeInline(); throw error; }
    nav.setAttribute("data-packpier-background-active", "");
    suppress(nav.querySelector(selectedItem));
    button.setAttribute("aria-current", "page");
    return true;
  }

  function refresh() {
    const anchors = [...document.querySelectorAll(navSelector + " " + appearanceSelector)];
    const anchor = anchors.find(visible);
    const nextNav = (anchor ?? anchors.find(item => item.closest("nav") === nav) ?? anchors[0])
      ?.closest("nav") ?? null;
    if (nav !== nextNav) {
      nav?.removeEventListener("click", nativeSelection, true);
      closeInline();
      nav = nextNav;
      nav?.addEventListener("click", nativeSelection, true);
      settingsObserver.disconnect();
      if (nav) {
        settingsObserver.observe(nav, { attributes: true, subtree: true,
          attributeFilter: ["aria-current", "hidden", "aria-hidden", "inert"] });
        for (let ancestor = nav.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
          settingsObserver.observe(ancestor, { attributes: true,
            attributeFilter: ["hidden", "aria-hidden", "inert", "open", "data-state", "style", "class"] });
        }
      }
    }
    if (panel) {
      const selected = nav?.querySelector(selectedItem);
      if (content?.parentElement !== panel || !panel.isConnected || !visible(panel) ||
          (selected && previous && selected !== previous && (previousIdentity === null || identity(selected) !== previousIdentity))) {
        closeInline();
      } else if (selected) {
        if (previous !== selected) previous?.removeAttribute("data-packpier-background-suppressed");
        suppress(selected);
      }
    }
    if (!anchor) { button.remove(); return; }
    const title = backgroundTitle();
    if (label.textContent !== title) label.textContent = title;
    if (anchor.nextElementSibling !== button) anchor.after(button);
  }

  button.addEventListener("click", () => { if (!openInline()) openSheet(); });
  const markers = "[data-settings-nav-scroll-container]," + appearanceSelector;
  window.addEventListener("popstate", closeInline);
  const settingsObserver = new MutationObserver(refresh);
  const observer = new MutationObserver(records => {
    if ((nav && !nav.isConnected) || (content && !content.isConnected) ||
        records.some(record => record.type === "attributes" ||
          nav?.contains(record.target) || record.target === panel ||
          Array.from(record.addedNodes).some(node => node.nodeType === 1 &&
            (node.matches(markers) || node.querySelector(markers))))) refresh();
  });
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-settings-nav-scroll-container", "data-settings-panel-slug"],
  });
  observer.observe(document.documentElement, {attributes: true, attributeFilter: ["lang"]});
  refresh();
  return {
    openInline,
    unregister() {
      observer.disconnect();
      settingsObserver.disconnect();
      window.removeEventListener("popstate", closeInline);
      nav?.removeEventListener("click", nativeSelection, true);
      closeInline();
      button.remove();
    },
  };
}
