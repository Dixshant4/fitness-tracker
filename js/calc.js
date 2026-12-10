export function ingredientCalories(ingredient, quantity) {
  if (!ingredient || quantity == null) return 0;
  if (ingredient.calorieType === "perGram") return (ingredient.calPerGram || 0) * quantity;
  if (ingredient.calorieType === "perUnit") return (ingredient.calPerUnit || 0) * quantity;
  return 0;
}

export function mealComponentCalories(component, ingredient) {
  if (component.fixedCal != null) return component.fixedCal;
  return ingredientCalories(ingredient, component.quantity);
}

export function mealBaseCalories(meal) {
  if (meal.totalCalories != null) return meal.totalCalories;
  return 0;
}

export function round(n) {
  return Math.round(n);
}

export function byId(items) {
  const map = {};
  for (const item of items) map[item.id] = item;
  return map;
}
