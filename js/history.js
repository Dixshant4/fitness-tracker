import { getAll, getSetting } from "./db.js";
import { round } from "./calc.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function sortKey(s) {
  return s.date ? [0, s.date] : [1, -(s.orderIndex || 0)];
}

export async function render(root) {
  const [entries, sessions, splits, exercises, goal] = await Promise.all([
    getAll("foodLogEntries"),
    getAll("gymSessions"),
    getAll("workoutSplits"),
    getAll("exercises"),
    getSetting("calorieGoal", 1900),
  ]);
  splits.sort((a, b) => a.order - b.order);

  const byDate = {};
  for (const e of entries) {
    const d = byDate[e.date] || (byDate[e.date] = { cal: 0, protein: 0 });
    d.cal += e.calories || 0;
    d.protein += e.protein || 0;
  }
  const days = Object.keys(byDate).sort((a, b) => b.localeCompare(a)).slice(0, 30);

  root.innerHTML = `
    <div class="section-title">Daily totals vs goal</div>
    <div class="list" id="food-history-list"></div>

    <div class="section-title">Gym sessions</div>
    <div class="pill-row" id="split-filter"></div>
    <div class="list" id="gym-history-list"></div>
  `;

  const foodList = root.querySelector("#food-history-list");
  if (!days.length) {
    foodList.innerHTML = `<div class="empty-state">No food history yet.</div>`;
  } else {
    foodList.innerHTML = days.map((d) => {
      const total = round(byDate[d].cal);
      const protein = round(byDate[d].protein);
      const over = total > goal;
      return `
        <div class="list-row">
          <div>
            <div class="row-title">${esc(d)}</div>
            ${protein ? `<div class="row-sub">${protein}g protein</div>` : ""}
          </div>
          <div class="row-cal" style="color:${over ? "var(--bad)" : "var(--good)"}">${total.toLocaleString()} / ${goal.toLocaleString()}</div>
        </div>
      `;
    }).join("");
  }

  const exercisesById = {};
  exercises.forEach((e) => (exercisesById[e.id] = e));
  const splitsById = {};
  splits.forEach((s) => (splitsById[s.id] = s));

  const filterEl = root.querySelector("#split-filter");
  let activeSplit = "all";
  filterEl.innerHTML = [{ id: "all", name: "All" }, ...splits].map((s) => `
    <button class="pill ${s.id === activeSplit ? "active" : ""}" data-split="${s.id}">${esc(s.name)}</button>
  `).join("");

  function drawGymList() {
    filterEl.querySelectorAll(".pill").forEach((p) => p.classList.toggle("active", p.dataset.split === activeSplit));
    const filtered = sessions
      .filter((s) => activeSplit === "all" || s.splitId === activeSplit)
      .sort((a, b) => {
        const ka = sortKey(a), kb = sortKey(b);
        if (ka[0] !== kb[0]) return ka[0] - kb[0];
        return ka[1] < kb[1] ? 1 : ka[1] > kb[1] ? -1 : 0;
      })
      .slice(0, 25);

    const gymList = root.querySelector("#gym-history-list");
    if (!filtered.length) {
      gymList.innerHTML = `<div class="empty-state">No sessions logged yet.</div>`;
      return;
    }
    gymList.innerHTML = filtered.map((s) => {
      const summary = s.entries.map((e) => {
        const name = exercisesById[e.exerciseId]?.name || "?";
        const skip = e.status === "skipped";
        const w = e.weight != null ? `${e.weight}${e.weightSecondary != null ? "/" + e.weightSecondary : ""}${e.weightUnit || ""}` : "";
        const rs = (e.reps != null && e.sets != null) ? ` x${e.reps}x${e.sets}` : (e.sets != null ? ` x${e.sets}` : "");
        return `<span style="${skip ? "text-decoration:line-through;opacity:0.5" : ""}">${esc(name)}${w ? ": " + esc(w) : ""}${rs}</span>`;
      }).join(", ");
      return `
        <div class="list-row" style="align-items:flex-start;flex-direction:column;gap:4px">
          <div class="row-title">${esc(splitsById[s.splitId]?.name || "")} &middot; ${esc(s.date || s.weekLabel || "")}</div>
          <div class="row-sub">${summary}</div>
        </div>
      `;
    }).join("");
  }

  filterEl.querySelectorAll(".pill").forEach((p) => p.addEventListener("click", () => {
    activeSplit = p.dataset.split;
    drawGymList();
  }));
  drawGymList();
}
