// First-party effects for a host document. The host provides each plugin's services.
import { pSign, prismEffect, customBackground } from "./built-in-entry.js";

const bundled = new Map([
  ["p-sign", pSign],
  ["prism", prismEffect],
  ["custom-background", customBackground],
]);

// Inspect selectors so comments and CSS strings in Codex's own sheets are untouched.
const legacySelector = /(?:\.packpier-p-sign(?![\w-])|\.prism-[\w-]+|\[data-(?:packpier-cbgp[\w-]*|packpier-settings-overlay|prism-[\w-]+)(?=[\s~|^$*=\]]))/;

function usesLegacySelectors(rules) {
  return Array.from(rules ?? []).some(rule =>
    legacySelector.test(rule.selectorText ?? "") || usesLegacySelectors(rule.cssRules));
}

export function createWindowEffects({ prismService, backgroundService, settingsSections }) {
  for (const style of document.querySelectorAll("style:not([data-packpier-style])")) {
    if (usesLegacySelectors(style.sheet?.cssRules)) style.remove();
  }
  const mounted = [];
  const installed = new Map();
  function mount(id, effect) {
    for (const orphan of document.querySelectorAll('style[data-packpier-style="' + id + '"]')) orphan.remove();
    const root = document.createElement("div");
    root.dataset.packpierPlugin = id;
    document.body.append(root);
    const cleanups = [() => root.remove()];
    const onCleanup = callback => cleanups.push(callback);
    try {
      if (effect.css) {
        const style = document.createElement("style");
        style.dataset.packpierStyle = id;
        style.textContent = effect.css;
        document.head.append(style);
        onCleanup(() => style.remove());
      }
      effect.activate({
        root, onCleanup, api: { registerCleanup: onCleanup },
        node: id === "prism" ? prismService : id === "custom-background" ? backgroundService : undefined,
        ui: id === "custom-background" ? { settingsSections } : undefined,
      });
    } catch (error) {
      dispose(cleanups);
      throw error;
    }
    return cleanups;
  }
  function dispose(cleanups) {
    for (const clean of cleanups.reverse()) {
      try { clean(); } catch (error) { console.error("Packpier effect cleanup failed", error); }
    }
  }
  function trim(count) {
    while (mounted.length > count) dispose(mounted.pop().cleanups);
  }
  return {
    setRenderer(id, effect) {
      if (!bundled.has(id)) throw new Error("Unknown built-in plugin");
      if (effect === null) {
        installed.delete(id);
        return;
      }
      if (typeof effect?.activate !== "function" ||
          (effect.css !== undefined && typeof effect.css !== "string")) {
        throw new Error("Invalid built-in renderer");
      }
      installed.set(id, effect);
    },
    apply({ enabled, packages, disabledPackageIDs = [] }) {
      const disabled = new Set(disabledPackageIDs);
      const wanted = enabled ? packages.filter(({ id }) => bundled.has(id) && !disabled.has(id)) : [];
      const effectFor = id => installed.get(id) ?? bundled.get(id);
      const errors = {};
      function add(id, index = mounted.length) {
        const effect = effectFor(id);
        try { mounted.splice(index, 0, { id, effect, cleanups: mount(id, effect) }); }
        catch (error) { errors[id] = String(error.message ?? error); }
      }
      if (wanted.length === mounted.length && wanted.every(({ id }, index) => id === mounted[index].id)) {
        for (const { id } of wanted) {
          const index = mounted.findIndex(item => item.id === id);
          if (mounted[index].effect === effectFor(id)) continue;
          const [previous] = mounted.splice(index, 1);
          dispose(previous.cleanups);
          add(id, index);
          if (errors[id]) {
            try { mounted.splice(index, 0, { ...previous, cleanups: mount(id, previous.effect) }); }
            catch (error) { console.error("Packpier could not restore the previous plugin", error); }
          }
        }
        return { mounted: mounted.map(item => item.id), errors };
      }
      // P-Sign provides shortcuts and can join or leave an existing set of effects.
      // Preserve the other effects and open settings panes when only its switch changes.
      const signIndex = mounted.findIndex(item => item.id === "p-sign");
      const nextSign = wanted.findIndex(item => item.id === "p-sign");
      if (signIndex >= 0 && nextSign < 0) dispose(mounted.splice(signIndex, 1)[0].cleanups);
      if (signIndex < 0 && nextSign >= 0 && mounted.length > 0 && mounted.length + 1 === wanted.length &&
          wanted.filter(item => item.id !== "p-sign").every((item, index) => item.id === mounted[index].id &&
            effectFor(item.id) === mounted[index].effect)) {
        add("p-sign", nextSign);
        return { mounted: mounted.map(item => item.id), errors };
      }
      let keep = 0;
      while (keep < wanted.length && keep < mounted.length && wanted[keep].id === mounted[keep].id &&
          effectFor(wanted[keep].id) === mounted[keep].effect)
        keep++;
      trim(keep);
      for (const { id } of wanted.slice(keep)) add(id);
      return { mounted: mounted.map(item => item.id), errors };
    },
    close() { trim(0); },
  };
}
