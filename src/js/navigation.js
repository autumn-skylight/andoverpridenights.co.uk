document.querySelectorAll(".site-header, .date-header").forEach((header) => {
  const navToggle = header.querySelector(".nav-toggle");
  const siteNavigation = header.querySelector(".site-nav");

  if (!navToggle || !siteNavigation) {
    return;
  }

  const closeNavigation = () => {
    navToggle.setAttribute("aria-expanded", "false");
    siteNavigation.classList.remove("is-open");
  };

  navToggle.addEventListener("click", () => {
    const isOpen = navToggle.getAttribute("aria-expanded") === "true";
    navToggle.setAttribute("aria-expanded", String(!isOpen));
    siteNavigation.classList.toggle("is-open", !isOpen);
  });

  siteNavigation.addEventListener("click", (event) => {
    if (event.target.closest("a")) {
      closeNavigation();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && navToggle.getAttribute("aria-expanded") === "true") {
      closeNavigation();
      navToggle.focus();
    }
  });
});

const currentPath = window.location.pathname;
document.querySelectorAll(".nav-link").forEach((link) => {
  const linkPath = new URL(link.href).pathname;
  const normalizedCurrentPath = currentPath === "/" ? "/index.html" : currentPath;

  if (linkPath === normalizedCurrentPath) {
    link.classList.add("active");
    link.setAttribute("aria-current", "page");
  }
});
