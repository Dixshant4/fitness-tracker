import { getAll, getByIndex, put, newId, todayISO } from "./db.js";
import { openSheet, closeSheet } from "./sheet.js";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function mostRecentSession(sessions, splitId) {
  const candidates = sessions.filter((s) => s.splitId === splitId);
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (a.date && b.date) return b.date.localeCompare(a.date);
    if (a.date) return -1;
    if (b.date) return 1;
    return (b.orderIndex || 0) - (a.orderIndex || 0);
  });
  return candidates[0];
}

export async function render(root) {
  const [splits, sessions] = await Promise.all([
    getAll("workoutSplits"),
    getAll("gymSessions"),
  ]);
  splits.sort((a, b) => a.order - b.order);

  root.innerHTML = `
    <div class="section-title">Pick today's split</div>
    <div class="split-grid" id="split-grid"></div>
    <div class="section-title">Recent sessions</div>
    <div class="list" id="recent-list"></div>
  `;

  const grid = root.querySelector("#split-grid");
  grid.innerHTML = splits.map((s) => {
    const recent = mostRecentSession(sessions, s.id);
    return `
      <button class="split-card" data-split="${s.id}">
        ${esc(s.name)}
        <div class="split-meta">${recent ? "last: " + esc(recent.weekLabel || recent.date || "") : "no history"}</div>
      </button>
    `;
  }).join("");
  grid.querySelectorAll(".split-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const split = splits.find((s) => s.id === btn.dataset.split);
      renderSession(root, split, sessions);
    });
  });

  const recentList = root.querySelector("#recent-list");
  const recentSessions = [...sessions]
    .sort((a, b) => {
      if (a.date && b.date) return b.date.localeCompare(a.date);
      if (a.date) return -1;
      if (b.date) return 1;
      return (b.orderIndex || 0) - (a.orderIndex || 0);
    })
    .slice(0, 8);
  if (!recentSessions.length) {
    recentList.innerHTML = `<div class="empty-state">No sessions logged yet.</div>`;
  } else {
    const splitsById = {};
    splits.forEach((s) => (splitsById[s.id] = s));
    recentList.innerHTML = recentSessions.map((s) => `
      <div class="list-row">
        <div>
          <div class="row-title">${esc(splitsById[s.splitId]?.name || "")}</div>
          <div class="row-sub">${esc(s.date || s.weekLabel || "")} · ${s.entries.length} exercises</div>
        </div>
      </div>
    `).join("");
  }
}

async function renderSession(root, split, allSessions) {
  const exercises = await getAll("exercises");
  const previous = mostRecentSession(allSessions, split.id);

  const splitExerciseIds = new Set(
    exercises.filter((e) => e.defaultSplitId === split.id).map((e) => e.id)
  );
  const exercisesById = {};
  exercises.forEach((e) => (exercisesById[e.id] = e));

  // start the working set from the previous session (if any) so weight/reps/sets
  // pre-fill as editable defaults; otherwise fall back to this split's exercise library.
  let entries;
  if (previous) {
    entries = previous.entries.map((e) => ({ ...e, status: "completed" }));
  } else {
    entries = [...splitExerciseIds].map((id) => ({
      exerciseId: id, weight: null, weightUnit: "lbs", weightSecondary: null,
      reps: null, sets: null, status: "completed", note: null,
    }));
  }

  function draw() {
    root.innerHTML = `
      <button class="btn-ghost" id="back-btn" style="margin-bottom:10px">&larr; Splits</button>
      <div class="section-title">${esc(split.name)} &middot; today</div>
      <div class="list" id="session-list"></div>
      <button class="btn btn-secondary btn-block" id="add-exercise-btn" style="margin-top:14px">+ Add exercise</button>
      <button class="btn btn-primary btn-block" id="save-session-btn" style="margin-top:10px">Save session</button>
    `;

    const list = root.querySelector("#session-list");
    list.innerHTML = entries.map((e, idx) => {
      const ex = exercisesById[e.exerciseId];
      const name = ex ? ex.name : "Exercise";
      return `
        <div class="card" style="padding:12px 14px;margin-bottom:10px" data-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div class="row-title ${e.status === "skipped" ? "skipped-text" : ""}" style="${e.status === "skipped" ? "text-decoration:line-through;opacity:0.55" : ""}">${esc(name)}</div>
            <button class="btn-ghost skip-btn" data-idx="${idx}">${e.status === "skipped" ? "Undo" : "Skip"}</button>
          </div>
          <div style="display:flex;gap:8px">
            <div class="field" style="flex:1;margin-bottom:0">
              <label>Weight</label>
              <input type="number" inputmode="decimal" class="w-input" data-idx="${idx}" value="${e.weight ?? ""}" />
            </div>
            <div class="field" style="flex:1;margin-bottom:0">
              <label>Reps</label>
              <input type="number" inputmode="numeric" class="r-input" data-idx="${idx}" value="${e.reps ?? ""}" />
            </div>
            <div class="field" style="flex:1;margin-bottom:0">
              <label>Sets</label>
              <input type="number" inputmode="numeric" class="s-input" data-idx="${idx}" value="${e.sets ?? ""}" />
            </div>
          </div>
        </div>
      `;
    }).join("") || `<div class="empty-state">No exercises yet - add one below.</div>`;

    list.querySelectorAll(".w-input").forEach((inp) => inp.addEventListener("input", () => {
      entries[inp.dataset.idx].weight = inp.value === "" ? null : parseFloat(inp.value);
    }));
    list.querySelectorAll(".r-input").forEach((inp) => inp.addEventListener("input", () => {
      entries[inp.dataset.idx].reps = inp.value === "" ? null : parseInt(inp.value, 10);
    }));
    list.querySelectorAll(".s-input").forEach((inp) => inp.addEventListener("input", () => {
      entries[inp.dataset.idx].sets = inp.value === "" ? null : parseInt(inp.value, 10);
    }));
    list.querySelectorAll(".skip-btn").forEach((btn) => btn.addEventListener("click", () => {
      const e = entries[btn.dataset.idx];
      e.status = e.status === "skipped" ? "completed" : "skipped";
      draw();
    }));

    root.querySelector("#back-btn").addEventListener("click", () => render(root));
    root.querySelector("#add-exercise-btn").addEventListener("click", () => openAddExerciseSheet());
    root.querySelector("#save-session-btn").addEventListener("click", saveSession);
  }

  function openAddExerciseSheet() {
    const html = `
      <h2>Add exercise</h2>
      <div class="field"><label>Exercise name</label><input id="ex-name" placeholder="e.g. Cable rows" /></div>
      <button class="btn btn-primary btn-block" id="ex-save">Add to session</button>
    `;
    openSheet(html, (content) => {
      content.querySelector("#ex-save").addEventListener("click", async () => {
        const name = content.querySelector("#ex-name").value.trim();
        if (!name) return;
        const key = name.toLowerCase();
        let ex = exercises.find((e) => e.name.toLowerCase() === key);
        if (!ex) {
          ex = { id: newId("ex"), name, defaultSplitId: split.id };
          await put("exercises", ex);
          exercises.push(ex);
          exercisesById[ex.id] = ex;
        }
        entries.push({
          exerciseId: ex.id, weight: null, weightUnit: "lbs", weightSecondary: null,
          reps: null, sets: null, status: "completed", note: null,
        });
        closeSheet();
        draw();
      });
    });
  }

  async function saveSession() {
    const session = {
      id: newId("session"),
      date: todayISO(),
      orderIndex: Date.now(),
      splitId: split.id,
      weekLabel: null,
      entries,
    };
    await put("gymSessions", session);
    render(root);
  }

  draw();
}
