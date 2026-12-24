// Dark mode: the saved choice, else the system setting. Loaded in <head>
// without defer so the page never paints light first.
(function () {
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem("theme"); } catch (e) {}
  function apply(dark) {
    root.dataset.theme = dark ? "dark" : "light";
    document.querySelectorAll(".theme-toggle").forEach(function (b) { b.setAttribute("aria-pressed", dark); });
  }
  apply(saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
  document.addEventListener("DOMContentLoaded", function () { apply(root.dataset.theme === "dark"); });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".theme-toggle")) return;
    var dark = root.dataset.theme !== "dark";
    apply(dark);
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) {}
    if (window.analytics) window.analytics.trackThemeToggled(dark ? "dark" : "light");
  });
})();
