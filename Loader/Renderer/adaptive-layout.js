// Bundled into each independently signed renderer. Measure actual controls, not
// display:contents wrappers (including Codex's active-page marker).
function visible(node) {
  if (!node?.isConnected || node.closest('[hidden],[inert],[aria-hidden="true"],[data-sidebar-thread-drag-overlay],[data-plugin-contextual-navigation]')) return false;
  const r = node.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth &&
    r.bottom > 0 && r.top < innerHeight && getComputedStyle(node).visibility === "visible";
}

function zoom(node) {
  const value = node.currentCSSZoom;
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function horizontal(node) {
  const style = getComputedStyle(node);
  return style.display.includes("flex") && style.flexDirection === "row" && style.flexWrap === "nowrap";
}

// Only the shell can contain the sidebar, settings nav or wallpaper surfaces.
// Avoid walking every message subtree when Codex swaps virtualized turns.
const transcript = '[data-virtualized-turn],[data-app-action-timeline-scroll],[class~="[container-name:thread-content]"]';
export function touchesShell(record, selector) {
  if (record.target.closest?.(transcript)) return false;
  for (const nodes of [record.addedNodes, record.removedNodes]) {
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches(selector) || (!node.matches(transcript) && node.querySelector(selector))) return true;
    }
  }
  return false;
}

export const layout = { visible, zoom, horizontal, touchesShell };
