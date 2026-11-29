// Runs before the hero paints so the page doesn't jump from static panels to the scroll stage.
// Same conditions as hero.js: motion allowed and the APIs it needs exist.
if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches && window.fetch && "decode" in HTMLImageElement.prototype) document.documentElement.classList.add("scrub");
