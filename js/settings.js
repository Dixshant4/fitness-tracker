import { getAll, put, remove, getSetting, setSetting } from "./db.js";
import { openSheet, closeSheet } from "./sheet.js";
import { round } from "./calc.js";
import { ingredientSubtext } from "./food.js";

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

    <div class="section-title">Ingredients - calories per 100g (${ingredients.length})</div>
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
    <button class="list-row clickable" data-id="${i.id}">
      <div>
        <div class="row-title">${esc(i.name)}</div>
        <div class="row-sub">${ingredientSubtext(i)}</div>
      </div>
      <span class="row-delete" data-del="${i.id}">✕</span>
    </button>
  `).join("") || `<div class="empty-state">No ingredients yet.</div>`;
  ingList.querySelectorAll(".list-row").forEach((rowBtn) => {
    rowBtn.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-del]")) return;
      const ing = ingredients.find((i) => i.id === rowBtn.dataset.id);
      openIngredientEditSheet(root, ing);
    });
  });
  ingList.querySelectorAll("[data-del]").forEach((btn) => btn.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    await remove("ingredients", btn.dataset.del);
    render(root);
  }));

  const mealList = root.querySelector("#meal-list");
  mealList.innerHTML = meals.map((m) => `
    <button class="list-row clickable" data-id="${m.id}">
      <div>
        <div class="row-title">${esc(m.name)}</div>
        <div class="row-sub">${round(m.totalCalories)} Cal &middot; ${m.servings} serving${m.servings === 1 ? "" : "s"}</div>
      </div>
      <span class="row-delete" data-del="${m.id}">✕</span>
    </button>
  `).join("") || `<div class="empty-state">No meals yet.</div>`;
  mealList.querySelectorAll(".list-row").forEach((rowBtn) => {
    rowBtn.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-del]")) return;
      const meal = meals.find((m) => m.id === rowBtn.dataset.id);
      openMealEditSheet(root, meal);
    });
  });
  mealList.querySelectorAll("[data-del]").forEach((btn) => btn.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    await remove("mealTemplates", btn.dataset.del);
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

function openIngredientEditSheet(root, ing) {
  const isPerGram = ing.calorieType === "perGram";
  const html = `
    <h2>Edit ingredient</h2>
    <div class="field"><label>Name</label><input id="ie-name" value="${esc(ing.name)}" /></div>
    <div class="field"><label>Calorie type</label>
      <select id="ie-type">
        <option value="perGram" ${isPerGram ? "selected" : ""}>Has calories (weighed in grams)</option>
        <option value="none" ${!isPerGram ? "selected" : ""}>No significant calories</option>
      </select>
    </div>
    <div class="field" id="ie-value-field" ${isPerGram ? "" : "hidden"}>
      <label>Calories per 100g</label>
      <input id="ie-value" type="number" inputmode="decimal" value="${isPerGram ? round(ing.calPerGram * 100) : ""}" />
    </div>
    <button class="btn btn-primary btn-block" id="ie-save">Save</button>
  `;
  openSheet(html, (content) => {
    const typeSel = content.querySelector("#ie-type");
    const valueField = content.querySelector("#ie-value-field");
    typeSel.addEventListener("change", () => {
      valueField.hidden = typeSel.value === "none";
    });
    content.querySelector("#ie-save").addEventListener("click", async () => {
      const name = content.querySelector("#ie-name").value.trim();
      const type = typeSel.value;
      if (!name) return;
      const updated = { ...ing, name, calorieType: type };
      if (type === "perGram") {
        updated.calPerGram = (parseFloat(content.querySelector("#ie-value").value) || 0) / 100;
      } else {
        delete updated.calPerGram;
      }
      await put("ingredients", updated);
      closeSheet();
      render(root);
    });
  });
}

function openMealEditSheet(root, meal) {
  const html = `
    <h2>Edit meal</h2>
    <div class="field"><label>Name</label><input id="me-name" value="${esc(meal.name)}" /></div>
    <div class="field"><label>Total calories (whole recipe)</label><input id="me-cal" type="number" inputmode="numeric" value="${round(meal.totalCalories)}" /></div>
    <div class="field"><label>Servings</label><input id="me-servings" type="number" inputmode="numeric" value="${meal.servings}" /></div>
    <button class="btn btn-primary btn-block" id="me-save">Save</button>
  `;
  openSheet(html, (content) => {
    content.querySelector("#me-save").addEventListener("click", async () => {
      const name = content.querySelector("#me-name").value.trim();
      const cal = parseFloat(content.querySelector("#me-cal").value);
      const servings = parseFloat(content.querySelector("#me-servings").value) || 1;
      if (!name || !cal) return;
      await put("mealTemplates", { ...meal, name, totalCalories: cal, servings });
      closeSheet();
      render(root);
    });
  });
}
