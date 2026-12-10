import { openDB, seedIfEmpty, migrateLegacyIngredients } from "./db.js";
import { render as renderFood } from "./food.js";
import { render as renderGym } from "./gym.js";
import { render as renderHistory } from "./history.js";
import { render as renderSettings } from "./settings.js";

const viewRoot = document.getElementById("view-root");
const topbarTitle = document.getElementById("topbar-title");
const tabButtons = document.querySelectorAll(".tab-btn");

const TABS = {
  food: { title: "Today", render: renderFood },
  gym: { title: "Gym", render: renderGym },
  history: { title: "History", render: renderHistory },
  settings: { title: "Settings", render: renderSettings },
};

async function showTab(name) {
  tabButtons.forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  topbarTitle.textContent = TABS[name].title;
  viewRoot.scrollTop = 0;
  viewRoot.innerHTML = "";
  await TABS[name].render(viewRoot);
}

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
});

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("service-worker.js");
  } catch (e) {
    console.error("Service worker registration failed", e);
  }
}

async function main() {
  await openDB();
  await seedIfEmpty();
  await migrateLegacyIngredients();
  await showTab("food");
  registerServiceWorker();
}

main();
