const sheetEl = document.getElementById("sheet");
const backdrop = document.getElementById("sheet-backdrop");
const content = document.getElementById("sheet-content");

export function openSheet(html, onMount) {
  content.innerHTML = html;
  sheetEl.hidden = false;
  backdrop.hidden = false;
  // eslint-disable-next-line no-unused-expressions
  sheetEl.offsetHeight; // force reflow so the transition runs
  sheetEl.classList.add("show");
  backdrop.classList.add("show");
  if (onMount) onMount(content);
}

export function closeSheet() {
  sheetEl.classList.remove("show");
  backdrop.classList.remove("show");
  setTimeout(() => {
    sheetEl.hidden = true;
    backdrop.hidden = true;
    content.innerHTML = "";
  }, 220);
}

backdrop.addEventListener("click", closeSheet);
