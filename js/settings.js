import { getAll, remove, getSetting, setSetting } from "./db.js";
import { round } from "./calc.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export async function render(root) {
  const [goal, ingredients, meals, exercises, splits] = await Promise.all([
    getSetting("calorieGoal", 1900),
    getAll("ingredients"),
    getAll("mealTemplates"),
    getAll("exercises"),
    getAll("workoutSplits"),
  ]);
  ingredients.sort((a, b) => a.name.localeCompare(b.name));
  meals.sort((a, b) => a.name.localeCompare(b.name));
  exercises.sort((a, b) => a.name.localeCompare(b.name));
  const splitsById = {};
  splits.forEach((s) => (splitsById[s.id] = s));

  root.innerHTML = `
    <div class="card">
      <div class="field" style="margin-bottom:10px">
        <label>Daily calorie goal</label>
        <input id="goal-input" type="number" inputmode="numeric" value="${goal}" />
      </div>
      <button class="btn btn-primary btn-block" id="goal-save">Save goal</button>
    </div>

    <div class="section-title">Ingredients (${ingredients.length})</div>
    <div class="list" id="ing-list"></div>

    <div class="section-title">Meals (${meals.length})</div>
    <div class="list" id="meal-list"></div>

    <div class="section-title">Exercises (${exercises.length})</div>
    <div class="list" id="ex-list"></div>
  `;

  root.querySelector("#goal-save").addEventListener("click", async () => {
    const v = parseInt(root.querySelector("#goal-input").value, 10);
    if (!v) return;
    await setSetting("calorieGoal", v);
    render(root);
  });

  const ingList = root.querySelector("#ing-list");
  ingList.innerHTML = ingredients.map((i) => `
    <div class="list-row">
      <div>
        <div class="row-title">${esc(i.name)}</div>
        <div class="row-sub">${ingSubtext(i)}</div>
      </div>
      <button class="row-delete" data-id="${i.id}">✕</button>
    </div>
  `).join("") || `<div class="empty-state">No ingredients yet.</div>`;
  ingList.querySelectorAll(".row-delete").forEach((btn) => btn.addEventListener("click", async () => {
    await remove("ingredients", btn.dataset.id);
    render(root);
  }));

  const mealList = root.querySelector("#meal-list");
  mealList.innerHTML = meals.map((m) => `
    <div class="list-row">
      <div>
        <div class="row-title">${esc(m.name)}</div>
        <div class="row-sub">${round(m.totalCalories)} Cal &middot; ${m.servings} serving${m.servings === 1 ? "" : "s"}</div>
      </div>
      <button class="row-delete" data-id="${m.id}">✕</button>
    </div>
  `).join("") || `<div class="empty-state">No meals yet.</div>`;
  mealList.querySelectorAll(".row-delete").forEach((btn) => btn.addEventListener("click", async () => {
    await remove("mealTemplates", btn.dataset.id);
    render(root);
  }));

  const exList = root.querySelector("#ex-list");
  exList.innerHTML = exercises.map((e) => `
    <div class="list-row">
      <div>
        <div class="row-title">${esc(e.name)}</div>
        <div class="row-sub">${esc(splitsById[e.defaultSplitId]?.name || "unassigned")}</div>
      </div>
      <button class="row-delete" data-id="${e.id}">✕</button>
    </div>
  `).join("") || `<div class="empty-state">No exercises yet.</div>`;
  exList.querySelectorAll(".row-delete").forEach((btn) => btn.addEventListener("click", async () => {
    await remove("exercises", btn.dataset.id);
    render(root);
  }));
}

function ingSubtext(i) {
  if (i.calorieType === "perGram") return `${i.calPerGram.toFixed(2)} Cal/g`;
  if (i.calorieType === "perUnit") return `${round(i.calPerUnit)} Cal / ${i.unitLabel || "unit"}`;
  return "no significant calories";
}
