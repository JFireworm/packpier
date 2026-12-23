// Codex 26.1215's companion footer renders [update ?? usage, companion].
// Only accept the update element actually committed to this action group.
// Never call React, retain account objects, or infer quota from the update icon.
const updateStates = new Set(["ready", "downloading", "installing"]);

// A rate-limit refresh can change usage without replacing the update element.
// In that case both buffers may match the DOM. Only trust the committed one.
function committedFooter(node) {
  if (!node.alternate || node.memoizedProps === node.alternate.memoizedProps) return node.memoizedProps;
  for (const candidate of [node, node.alternate]) {
    let root = candidate;
    for (let depth = 0; root.return && depth < 320; depth++) root = root.return;
    if (!root.return && root.stateNode?.current === root) return candidate.memoizedProps;
  }
}

function updateElement(actions) {
  const keys = Object.keys(actions);
  const props = actions[keys.find(k => k.startsWith("__reactProps$"))];
  const children = props?.children?.props?.children;
  if (!Array.isArray(children) || children.length !== 2) return;
  const update = children[0];
  if (!updateStates.has(update?.props?.appUpdateLifecycleState)) return;
  return { keys, props, update };
}

function footerUsage(actions, current) {
  if (!current) return;
  const { keys, props, update } = current;
  const fiber = actions[keys.find(k => k.startsWith("__reactFiber$"))];
  for (const branch of [fiber, fiber?.alternate]) {
    if (!branch || branch.memoizedProps !== props) continue;
    let node = branch.return;
    for (let i = 0; node && i < 8; i++, node = node.return) {
      const footer = node.memoizedProps;
      if (footer?.update !== update || !footer.profile || !footer.fallback) continue;
      const active = committedFooter(node);
      if (active?.update !== update) return;
      const source = active.usage?.props;
      const data = source?.usage;
      if (!data?.account_id || data.account_id !== source.currentAccount?.id ||
          data.ambient_usage?.default?.source?.kind !== "included") return;
      return data.rate_limit;
    }
  }
}

function remaining(window, now) {
  const used = window?.used_percent;
  if (!Number.isFinite(used) || used < 0 || used > 100 ||
      !Number.isFinite(window.reset_at) || window.reset_at <= now) return;
  return Math.round(100 - used);
}

export function readWeeklyUsage(actions, now = Date.now() / 1000, current = updateElement(actions)) {
  const limits = footerUsage(actions, current);
  if (!limits) return;
  const windows = [limits.primary_window, limits.secondary_window];
  const match = seconds => windows.find(w => Number.isFinite(w?.limit_window_seconds) &&
    Math.abs(w.limit_window_seconds - seconds) <= 60);
  const weekly = remaining(match(604800), now);
  if (weekly === undefined) return;
  return { weekly, fiveHour: remaining(match(18000), now) };
}

function description({ weekly, fiveHour }) {
  const lang = document.documentElement.lang.split("-")[0].toLowerCase();
  const [week, hours] = ({
    zh: ["本周剩余", "5 小时剩余"],
    ja: ["週間残り", "5 時間の残り"],
    ko: ["주간 잔여", "5시간 잔여"],
  })[lang] ?? ["Weekly limit ·", "5-hour limit ·"];
  const line = (name, value) => name + " " + value + "%" + (name.endsWith("·") ? " remaining" : "");
  return [line(week, weekly), ...(fiveHour === undefined ? [] : [line(hours, fiveHour)])].join("\n");
}

export function weeklyMeter() {
  const meter = document.createElement("span");
  meter.className = "pp-weekly-usage";
  meter.tabIndex = 0;
  meter.setAttribute("role", "img");
  meter.innerHTML = `<svg aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke-width="2">
    <circle cx="14" cy="14" r="12.5" stroke="var(--color-usage-meter-track, #8886)"/>
    <circle cx="14" cy="14" r="12.5" stroke="currentColor" stroke-linecap="round"
      transform="rotate(-90 14 14)" pathLength="100" stroke-dasharray="100"/>
    <path fill="currentColor" opacity=".65" d="M14 8.5 19.5 14 14 19.5 8.5 14Z"/>
  </svg>`;
  const progress = meter.querySelector("circle:last-of-type");
  let last, timer;
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }
  function sync(next) {
    const { actions, available } = next;
    last = { actions, available };
    // Reserve the additional 36px control and a native row gap. When the
    // original quota button returns, React no longer selects the update slot.
    const update = available >= 180 && !actions.querySelector('svg [stroke="var(--color-usage-meter-track)"]')
      ? updateElement(actions) : null;
    // Quota props can change without a DOM mutation during an update. Keep
    // polling even when the value has not arrived yet, but only in this slot.
    if (!update || document.hidden) stop();
    else if (timer === undefined) {
      timer = setInterval(() => {
        if (!last?.actions.isConnected || document.hidden) stop();
        else sync(last);
      }, 5000);
    }
    const value = update && readWeeklyUsage(actions, Date.now() / 1000, update);
    if (!value) {
      meter.remove();
      return;
    }
    const label = description(value);
    if (meter.getAttribute("aria-label") !== label) {
      meter.setAttribute("aria-label", label);
      progress.setAttribute("stroke-dashoffset", String(100 - value.weekly));
      progress.setAttribute("opacity", value.weekly === 0 ? "0" : "1");
      meter.toggleAttribute("data-low", value.weekly <= 20);
    }
    if (meter.nextElementSibling !== actions) actions.before(meter);
  }
  return {
    meter, sync,
    clear() { stop(); last = null; meter.remove(); },
  };
}
