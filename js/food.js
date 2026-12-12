import { getAll, getByIndex, put, remove, newId, todayISO, getSetting } from "./db.js";
import { openSheet, closeSheet } from "./sheet.js";
import { round } from "./calc.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export async function render(root) {
  const [entries, ingredients, meals, goal] = await Promise.all([
    getByIndex("foodLogEntries", "date", todayISO()),
    getAll("ingredients"),
    getAll("mealTemplates"),
    getSetting("calorieGoal", 1900),
  ]);

  entries.sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  const total = round(entries.reduce((sum, e) => sum + (e.calories || 0), 0));
  const totalProtein = round(entries.reduce((sum, e) => sum + (e.protein || 0), 0));
  const pct = goal ? total / goal : 0;
  const barClass = pct < 0.9 ? "good" : pct <= 1.05 ? "warn" : "bad";

  root.innerHTML = `
    <div class="card">
      <div class="goal-ring-row">
        <div class="goal-numbers">
          <div class="big">${total.toLocaleString()} <span style="font-size:1rem;color:var(--text-dim)">/ ${goal.toLocaleString()} Cal</span></div>
          <div class="sub">${entries.length} ${entries.length === 1 ? "entry" : "entries"} today &middot; ${totalProtein}g protein</div>
        </div>
      </div>
      <div class="progress-track"><div class="progress-fill ${barClass}" style="width:${Math.min(100, pct * 100)}%"></div></div>
    </div>

    <div class="cta-row">
      <button class="btn btn-primary" id="add-meal-btn">+ Meal</button>
      <button class="btn btn-primary" id="add-ingredient-btn">+ Ingredient</button>
    </div>

    <div class="section-title">Today's log</div>
    <div class="list" id="entries-list"></div>
  `;

  const list = root.querySelector("#entries-list");
  if (!entries.length) {
    list.innerHTML = `<div class="empty-state">Nothing logged yet today.</div>`;
  } else {
    list.innerHTML = entries.map((e) => `
      <div class="list-row">
        <div>
          <div class="row-title">${esc(e.label)}</div>
          <div class="row-sub">${entrySubtext(e)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:10px">
          <div class="row-cal">${round(e.calories)}</div>
          <button class="row-delete" data-id="${e.id}" aria-label="Delete">✕</button>
        </div>
      </div>
    `).join("");
    list.querySelectorAll(".row-delete").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await remove("foodLogEntries", btn.dataset.id);
        render(root);
      });
    });
  }

  root.querySelector("#add-meal-btn").addEventListener("click", () => openMealSheet(root, meals, ingredients));
  root.querySelector("#add-ingredient-btn").addEventListener("click", () => openIngredientSheet(root, ingredients));
}

function entrySubtext(e) {
  const proteinPart = e.protein ? `${round(e.protein)}g protein` : null;
  let base;
  if (e.type === "meal") {
    base = e.servingsOrWeight === 1 ? "1 serving" : `${e.servingsOrWeight} servings`;
  } else if (e.type === "ingredient") {
    base = e.qtyType === "grams" ? `${e.servingsOrWeight}g`
      : e.qtyType === "serving" ? `${e.servingsOrWeight} ${e.servingLabel || "serving"}${e.servingsOrWeight === 1 ? "" : "s"}`
      : "logged";
  } else {
    base = "";
  }
  return proteinPart ? `${base} &middot; ${proteinPart}` : base;
}

async function logEntry(root, entry) {
  entry.id = entry.id || newId("log");
  entry.date = todayISO();
  entry.createdAt = new Date().toISOString();
  entry.protein = entry.protein || 0;
  await put("foodLogEntries", entry);
  closeSheet();
  render(root);
}

// ---------------- Meal sheet ----------------

function openMealSheet(root, meals, ingredients, filter = "") {
  const filtered = meals.filter((m) => m.name.toLowerCase().includes(filter.toLowerCase()));
  const html = `
    <h2>Add a meal</h2>
    <input class="search-box" id="meal-search" placeholder="Search meals..." value="${esc(filter)}" />
    <div class="list" id="meal-list"></div>
    <button class="btn btn-ghost btn-block" id="new-meal-btn" style="margin-top:10px">+ New meal</button>
  `;
  openSheet(html, (content) => {
    const listEl = content.querySelector("#meal-list");
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">No meals match.</div>`;
    } else {
      listEl.innerHTML = filtered.map((m) => `
        <button class="list-row clickable" data-id="${m.id}">
          <div>
            <div class="row-title">${esc(m.name)}</div>
            <div class="row-sub">${m.servings > 1 ? `${m.servings} servings total` : "1 serving"}${m.totalProtein ? ` &middot; ${round(m.totalProtein)}g protein` : ""}</div>
          </div>
          <div class="row-cal">${round(m.totalCalories)}</div>
        </button>
      `).join("");
      listEl.querySelectorAll(".list-row").forEach((rowBtn) => {
        rowBtn.addEventListener("click", () => {
          const meal = meals.find((m) => m.id === rowBtn.dataset.id);
          openMealServingSheet(root, meal);
        });
      });
    }
    content.querySelector("#meal-search").addEventListener("input", (ev) => {
      openMealSheet(root, meals, ingredients, ev.target.value);
      content.querySelector("#meal-search")?.focus();
    });
    content.querySelector("#new-meal-btn").addEventListener("click", () => openNewMealForm(root));
  });
}

function openMealServingSheet(root, meal) {
  let servings = 1;
  const calPerServing = meal.totalCalories / (meal.servings || 1);
  const proteinPerServing = (meal.totalProtein || 0) / (meal.servings || 1);

  const html = `
    <h2>${esc(meal.name)}</h2>
    <div class="stepper">
      <button id="serv-minus">−</button>
      <div class="stepper-value" id="serv-value">1</div>
      <button id="serv-plus">+</button>
    </div>
    <div class="calc-preview" id="calc-preview">${round(calPerServing)} <span class="unit">Cal</span></div>
    <div class="calc-preview" id="protein-preview" style="font-size:1.1rem;margin-top:-12px">${round(proteinPerServing)}<span class="unit">g protein</span></div>
    <button class="btn btn-primary btn-block" id="confirm-add-meal">Add to today</button>
  `;
  openSheet(html, (content) => {
    const valueEl = content.querySelector("#serv-value");
    const previewEl = content.querySelector("#calc-preview");
    const proteinEl = content.querySelector("#protein-preview");
    const update = () => {
      valueEl.textContent = servings;
      previewEl.innerHTML = `${round(calPerServing * servings)} <span class="unit">Cal</span>`;
      proteinEl.innerHTML = `${round(proteinPerServing * servings)}<span class="unit">g protein</span>`;
    };
    content.querySelector("#serv-minus").addEventListener("click", () => {
      servings = Math.max(0.5, servings - 0.5);
      update();
    });
    content.querySelector("#serv-plus").addEventListener("click", () => {
      servings += 0.5;
      update();
    });
    content.querySelector("#confirm-add-meal").addEventListener("click", () => {
      logEntry(root, {
        type: "meal",
        refId: meal.id,
        label: meal.name,
        servingsOrWeight: servings,
        calories: round(calPerServing * servings),
        protein: round(proteinPerServing * servings),
      });
    });
  });
}

function openNewMealForm(root) {
  const html = `
    <h2>New meal</h2>
    <div class="field"><label>Name</label><input id="nm-name" placeholder="e.g. Chicken wrap" /></div>
    <div class="field"><label>Total calories (for the whole recipe)</label><input id="nm-cal" type="number" inputmode="numeric" placeholder="e.g. 650" /></div>
    <div class="field"><label>Total protein in grams (for the whole recipe)</label><input id="nm-protein" type="number" inputmode="numeric" placeholder="e.g. 40" /></div>
    <div class="field"><label>Servings</label><input id="nm-servings" type="number" inputmode="numeric" value="1" /></div>
    <button class="btn btn-primary btn-block" id="nm-save">Save meal</button>
  `;
  openSheet(html, (content) => {
    content.querySelector("#nm-save").addEventListener("click", async () => {
      const name = content.querySelector("#nm-name").value.trim();
      const cal = parseFloat(content.querySelector("#nm-cal").value);
      const protein = parseFloat(content.querySelector("#nm-protein").value) || 0;
      const servings = parseFloat(content.querySelector("#nm-servings").value) || 1;
      if (!name || !cal) return;
      const meal = {
        id: newId("meal"),
        name,
        servings,
        components: [],
        totalCalories: cal,
        totalProtein: protein,
      };
      await put("mealTemplates", meal);
      openMealServingSheet(root, meal);
    });
  });
}

// ---------------- Ingredient sheet ----------------

function openIngredientSheet(root, ingredients, filter = "") {
  const filtered = ingredients.filter((i) => i.name.toLowerCase().includes(filter.toLowerCase()));
  const html = `
    <h2>Add an ingredient</h2>
    <input class="search-box" id="ing-search" placeholder="Search ingredients..." value="${esc(filter)}" />
    <div class="list" id="ing-list"></div>
    <button class="btn btn-ghost btn-block" id="new-ing-btn" style="margin-top:10px">+ New ingredient</button>
  `;
  openSheet(html, (content) => {
    const listEl = content.querySelector("#ing-list");
    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">No ingredients match.</div>`;
    } else {
      listEl.innerHTML = filtered.map((i) => `
        <button class="list-row clickable" data-id="${i.id}">
          <div>
            <div class="row-title">${esc(i.name)}</div>
            <div class="row-sub">${ingredientSubtext(i)}</div>
          </div>
        </button>
      `).join("");
      listEl.querySelectorAll(".list-row").forEach((rowBtn) => {
        rowBtn.addEventListener("click", () => {
          const ing = ingredients.find((i) => i.id === rowBtn.dataset.id);
          openIngredientQuantitySheet(root, ing);
        });
      });
    }
    content.querySelector("#ing-search").addEventListener("input", (ev) => {
      openIngredientSheet(root, ingredients, ev.target.value);
      content.querySelector("#ing-search")?.focus();
    });
    content.querySelector("#new-ing-btn").addEventListener("click", () => openNewIngredientForm(root));
  });
}

export function ingredientSubtext(i) {
  if (i.calorieType === "perGram") {
    return `${round(i.calPerGram * 100)} Cal/100g &middot; ${round((i.proteinPerGram || 0) * 100)}g protein/100g`;
  }
  if (i.calorieType === "perServing") {
    return `${round(i.calPerServing)} Cal/${i.servingLabel || "serving"} &middot; ${round(i.proteinPerServing || 0)}g protein/${i.servingLabel || "serving"}`;
  }
  return "no significant calories";
}

function openIngredientQuantitySheet(root, ing) {
  if (ing.calorieType === "none") {
    logEntry(root, {
      type: "ingredient", refId: ing.id, label: ing.name,
      servingsOrWeight: 1, qtyType: "units", calories: 0, protein: 0,
    });
    return;
  }

  if (ing.calorieType === "perGram") {
    const html = `
      <h2>${esc(ing.name)}</h2>
      <div class="field"><label>Weight (grams)</label><input id="gram-input" type="number" inputmode="decimal" autofocus placeholder="e.g. 150" /></div>
      <div class="calc-preview" id="calc-preview">0 <span class="unit">Cal</span></div>
      <div class="calc-preview" id="protein-preview" style="font-size:1.1rem;margin-top:-12px">0<span class="unit">g protein</span></div>
      <button class="btn btn-primary btn-block" id="confirm-add-ing">Add to today</button>
    `;
    openSheet(html, (content) => {
      const input = content.querySelector("#gram-input");
      const preview = content.querySelector("#calc-preview");
      const proteinPreview = content.querySelector("#protein-preview");
      input.addEventListener("input", () => {
        const g = parseFloat(input.value) || 0;
        preview.innerHTML = `${round(g * ing.calPerGram)} <span class="unit">Cal</span>`;
        proteinPreview.innerHTML = `${round(g * (ing.proteinPerGram || 0))}<span class="unit">g protein</span>`;
      });
      content.querySelector("#confirm-add-ing").addEventListener("click", () => {
        const g = parseFloat(input.value) || 0;
        if (!g) return;
        logEntry(root, {
          type: "ingredient", refId: ing.id, label: ing.name,
          servingsOrWeight: g, qtyType: "grams",
          calories: round(g * ing.calPerGram), protein: round(g * (ing.proteinPerGram || 0)),
        });
      });
      setTimeout(() => input.focus(), 50);
    });
    return;
  }

  // perServing
  let count = 1;
  const html = `
    <h2>${esc(ing.name)}</h2>
    <div class="stepper">
      <button id="count-minus">−</button>
      <div class="stepper-value" id="count-value">1</div>
      <button id="count-plus">+</button>
    </div>
    <div class="calc-preview" id="calc-preview">${round(ing.calPerServing)} <span class="unit">Cal</span></div>
    <div class="calc-preview" id="protein-preview" style="font-size:1.1rem;margin-top:-12px">${round(ing.proteinPerServing || 0)}<span class="unit">g protein</span></div>
    <button class="btn btn-primary btn-block" id="confirm-add-ing">Add to today</button>
  `;
  openSheet(html, (content) => {
    const valueEl = content.querySelector("#count-value");
    const preview = content.querySelector("#calc-preview");
    const proteinPreview = content.querySelector("#protein-preview");
    const update = () => {
      valueEl.textContent = count;
      preview.innerHTML = `${round(ing.calPerServing * count)} <span class="unit">Cal</span>`;
      proteinPreview.innerHTML = `${round((ing.proteinPerServing || 0) * count)}<span class="unit">g protein</span>`;
    };
    content.querySelector("#count-minus").addEventListener("click", () => {
      count = Math.max(1, count - 1);
      update();
    });
    content.querySelector("#count-plus").addEventListener("click", () => {
      count += 1;
      update();
    });
    content.querySelector("#confirm-add-ing").addEventListener("click", () => {
      logEntry(root, {
        type: "ingredient", refId: ing.id, label: ing.name,
        servingsOrWeight: count, qtyType: "serving", servingLabel: ing.servingLabel,
        calories: round(ing.calPerServing * count), protein: round((ing.proteinPerServing || 0) * count),
      });
    });
  });
}

function openNewIngredientForm(root) {
  const html = `
    <h2>New ingredient</h2>
    <div class="field"><label>Name</label><input id="ni-name" placeholder="e.g. Rice" /></div>
    <div class="field"><label>Calorie type</label>
      <select id="ni-type">
        <option value="perGram">Per 100g (I'll enter a weight each time)</option>
        <option value="perServing">Per serving (I'll enter a count each time)</option>
        <option value="none">No significant calories</option>
      </select>
    </div>
    <div class="field" id="ni-per100-fields">
      <label>Calories per 100g</label><input id="ni-cal100" type="number" inputmode="decimal" placeholder="e.g. 160" />
      <label style="margin-top:10px">Protein per 100g (g)</label><input id="ni-protein100" type="number" inputmode="decimal" placeholder="e.g. 20" />
    </div>
    <div class="field" id="ni-serving-fields" hidden>
      <label>Calories per serving</label><input id="ni-cal-serving" type="number" inputmode="decimal" placeholder="e.g. 240" />
      <label style="margin-top:10px">Protein per serving (g)</label><input id="ni-protein-serving" type="number" inputmode="decimal" placeholder="e.g. 3" />
      <label style="margin-top:10px">Serving label (e.g. slice, piece)</label><input id="ni-serving-label" placeholder="piece" />
    </div>
    <button class="btn btn-primary btn-block" id="ni-save">Save ingredient</button>
  `;
  openSheet(html, (content) => {
    const typeSel = content.querySelector("#ni-type");
    const per100Fields = content.querySelector("#ni-per100-fields");
    const servingFields = content.querySelector("#ni-serving-fields");

    const syncFields = () => {
      const t = typeSel.value;
      per100Fields.hidden = t !== "perGram";
      servingFields.hidden = t !== "perServing";
    };
    typeSel.addEventListener("change", syncFields);
    syncFields();

    content.querySelector("#ni-save").addEventListener("click", async () => {
      const name = content.querySelector("#ni-name").value.trim();
      const type = typeSel.value;
      if (!name) return;
      const ing = { id: newId("ing"), name, calorieType: type };
      if (type === "perGram") {
        ing.calPerGram = (parseFloat(content.querySelector("#ni-cal100").value) || 0) / 100;
        ing.proteinPerGram = (parseFloat(content.querySelector("#ni-protein100").value) || 0) / 100;
      } else if (type === "perServing") {
        ing.calPerServing = parseFloat(content.querySelector("#ni-cal-serving").value) || 0;
        ing.proteinPerServing = parseFloat(content.querySelector("#ni-protein-serving").value) || 0;
        ing.servingLabel = content.querySelector("#ni-serving-label").value.trim() || "serving";
      }
      await put("ingredients", ing);
      openIngredientQuantitySheet(root, ing);
    });
  });
}
