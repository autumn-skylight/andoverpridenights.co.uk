const { createHash, createHmac, timingSafeEqual } = require("node:crypto");

const SESSION_COOKIE = "dates_session";
const SESSION_DURATION_SECONDS = 8 * 60 * 60;
const DATES_URL =
  process.env.DATES_JSON_URL ||
  "https://api.andoverpridenights.co.uk/dates.json";
const EARLIEST_MONTH = { year: 2026, month: 12, key: "2026-12" };

function signSession(expiresAt, secret) {
  return createHmac("sha256", secret)
    .update(`dates:${expiresAt}`)
    .digest("base64url");
}

function isEqual(left, right) {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();

  return timingSafeEqual(leftHash, rightHash);
}

function hasValidSession(req, secret) {
  const cookies = (req.headers.cookie || "").split(";");
  const sessionCookie = cookies
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));

  if (!sessionCookie) {
    return false;
  }

  const [expiresAt, signature] = sessionCookie
    .slice(SESSION_COOKIE.length + 1)
    .split(".");

  if (
    !/^\d+$/.test(expiresAt) ||
    Number(expiresAt) <= Math.floor(Date.now() / 1000)
  ) {
    return false;
  }

  return isEqual(signature || "", signSession(expiresAt, secret));
}

function formatDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date "${value}". Use YYYY-MM-DD.`);
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (date.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid calendar date "${value}".`);
  }

  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

async function loadDates() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(DATES_URL, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Dates API returned HTTP ${response.status}.`);
    }

    const dates = await response.json();

    if (!Array.isArray(dates)) {
      throw new Error("Dates API did not return a JSON array.");
    }

    return dates;
  } finally {
    clearTimeout(timeout);
  }
}

function parseMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(value || "")) {
    return null;
  }

  const [year, month] = value.split("-").map(Number);
  if (month < 1 || month > 12) {
    return null;
  }

  return { year, month, key: `${year}-${String(month).padStart(2, "0")}` };
}

function shiftMonth(selectedMonth, amount) {
  const date = new Date(
    Date.UTC(selectedMonth.year, selectedMonth.month - 1 + amount, 1),
  );

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`,
  };
}

function formatMonth(year, month) {
  return new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function getDefaultMonth(dates) {
  const validDates = dates
    .filter((entry) => typeof entry.date === "string")
    .sort((left, right) => left.date.localeCompare(right.date));
  const firstDate = validDates.find(
    (entry) => entry.date >= EARLIEST_MONTH.key,
  );
  return parseMonth(firstDate?.date.slice(0, 7) || EARLIEST_MONTH.key);
}

function ensureMinimumMonth(selectedMonth) {
  if (!selectedMonth) {
    return null;
  }

  const selectedKey = `${selectedMonth.year}-${String(selectedMonth.month).padStart(2, "0")}`;
  return selectedKey < EARLIEST_MONTH.key ? EARLIEST_MONTH : selectedMonth;
}

function renderList(dates) {
  if (!dates.length) {
    return `<p>No dates have been published yet.</p>`;
  }

  const sortedDates = [...dates].sort((left, right) =>
    String(left.date).localeCompare(String(right.date)),
  );
  const groupedDates = new Map();
  sortedDates.forEach((entry) => {
    const monthKey = entry.date.slice(0, 7);
    if (!groupedDates.has(monthKey)) {
      groupedDates.set(monthKey, []);
    }
    groupedDates.get(monthKey).push(entry);
  });

  return [...groupedDates.entries()]
    .map(([monthKey, monthDates]) => {
      const month = parseMonth(monthKey);
      return `
        <section class="dates-month-group" id="month-${monthKey}">
          <h2 class="dates-list-month">
            <a href="/dates?view=calendar&amp;month=${monthKey}">
              ${escapeHtml(formatMonth(month.year, month.month))}
            </a>
          </h2>
          <ol class="dates-list">
            ${monthDates
              .map(({ date, beside = "", underneath = "" }) => {
                const label = formatDate(date);
                const besideText =
                  typeof beside === "string" ? beside.trim() : "";
                const underneathText =
                  typeof underneath === "string" ? underneath.trim() : "";
                const besideMarkup = besideText
                  ? `<span class="date-update-beside">${escapeHtml(besideText)}</span>`
                  : "";
                const underneathMarkup = underneathText
                  ? `<p class="date-update-underneath">${escapeHtml(underneathText)}</p>`
                  : "";

                return `
                  <li id="date-${escapeHtml(date)}">
                    <a class="date-link" href="/dates?view=calendar&amp;month=${monthKey}&amp;date=${escapeHtml(date)}">
                      <strong>${label}</strong>${besideMarkup}
                    </a>
                    ${underneathMarkup}
                  </li>
                `;
              })
              .join("")}
          </ol>
        </section>
      `;
    })
    .join("");
}

function renderCalendar(dates, selectedMonth, selectedDate) {
  const year = selectedMonth.year;
  const month = selectedMonth.month;
  const firstDay = new Date(Date.UTC(year, month - 1, 1));
  const startingOffset = (firstDay.getUTCDay() + 6) % 7;
  const gridStart = new Date(firstDay);
  gridStart.setUTCDate(gridStart.getUTCDate() - startingOffset);
  const datesByDay = new Map(
    dates
      .filter((entry) => typeof entry.date === "string")
      .map((entry) => [entry.date, entry]),
  );

  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const day = new Date(gridStart);
    day.setUTCDate(gridStart.getUTCDate() + index);
    const key = day.toISOString().slice(0, 10);
    const outsideMonth = day.getUTCMonth() + 1 !== month;
    const entry = datesByDay.get(key);
    const beside =
      entry && typeof entry.beside === "string" ? entry.beside.trim() : "";
    const underneath =
      entry && typeof entry.underneath === "string"
        ? entry.underneath.trim()
        : "";

    cells.push(`
      <div class="calendar-day${outsideMonth ? " outside-month" : ""}${entry ? " has-event" : ""}" id="calendar-${key}">
        ${
          entry
            ? `<a href="/dates?view=calendar&amp;month=${selectedMonth.key}&amp;date=${key}" aria-label="Show details for ${escapeHtml(formatDate(key))}">
              <time datetime="${key}">${day.getUTCDate()}</time>
              <div class="calendar-event">
                ${beside ? `<strong>${escapeHtml(beside)}</strong>` : ""}
                ${underneath ? `<span>${escapeHtml(underneath)}</span>` : ""}
              </div>
            </a>`
            : `<time datetime="${key}">${day.getUTCDate()}</time>`
        }
      </div>
    `);
  }

  const previousMonth = shiftMonth(selectedMonth, -1);
  const nextMonth = shiftMonth(selectedMonth, 1);
  const monthName = formatMonth(year, month);
  const canGoBack =
    selectedMonth.year > EARLIEST_MONTH.year ||
    (selectedMonth.year === EARLIEST_MONTH.year &&
      selectedMonth.month > EARLIEST_MONTH.month);

  return `
    <div class="calendar-toolbar">
      ${
        canGoBack
          ? `<a href="/dates?view=calendar&amp;month=${previousMonth.key}" aria-label="Previous month">&larr;</a>`
          : `<span class="calendar-nav-disabled" aria-disabled="true">&larr;</span>`
      }
      <!--<a class="calendar-month-link" href="/dates?view=list&amp;month=${selectedMonth.key}#month-${selectedMonth.key}" title="Show all dates, starting at this month"> -->
        <h2>${escapeHtml(monthName)}</h2>
      </a>
      <a href="/dates?view=calendar&amp;month=${nextMonth.key}" aria-label="Next month">&rarr;</a>
    </div>
    <div class="calendar-grid" role="table" aria-label="${escapeHtml(monthName)}">
      ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        .map(
          (day) =>
            `<div class="calendar-weekday" role="columnheader">${day}</div>`,
        )
        .join("")}
      ${cells.join("")}
    </div>
    ${selectedDate ? renderEventDialog(datesByDay.get(selectedDate), selectedMonth) : ""}
  `;
}

function renderEventDialog(event, selectedMonth) {
  if (!event) {
    return "";
  }

  const date = event.date;
  const beside = typeof event.beside === "string" ? event.beside.trim() : "";
  const underneath =
    typeof event.underneath === "string" ? event.underneath.trim() : "";
  const closeUrl = `/dates?view=calendar&amp;month=${selectedMonth.key}`;

  return `
    <div class="event-overlay">
      <a class="event-backdrop" href="${closeUrl}" aria-label="Close event details"></a>
      <section class="event-dialog" role="dialog" aria-modal="true" aria-labelledby="event-dialog-title" tabindex="-1">
        <a class="event-dialog-close" href="${closeUrl}" aria-label="Close event details">&times;</a>
        <p class="eyebrow">Upcoming meet-up</p>
        <h2 id="event-dialog-title">${escapeHtml(formatDate(date))}</h2>
        ${beside ? `<p class="event-dialog-beside">${escapeHtml(beside)}</p>` : ""}
        ${underneath ? `<p>${escapeHtml(underneath)}</p>` : ""}
      </section>
    </div>
  `;
}

async function renderPage({
  authenticated,
  error = "",
  dates = [],
  view = "calendar",
  selectedMonth = null,
  selectedDate = "",
}) {
  let content;

  if (authenticated) {
    const month = selectedMonth || getDefaultMonth(dates);
    const viewTabs = `
      <nav class="dates-view-tabs" aria-label="Dates view">
        <a class="${view === "calendar" ? "active" : ""}" href="/dates?view=calendar&amp;month=${month.key}">Calendar</a>
        <a class="${view === "list" ? "active" : ""}" href="/dates?view=list&amp;month=${month.key}#month-${month.key}">All dates</a>
      </nav>
    `;

    content =
      viewTabs +
      (view === "list"
        ? renderList(dates)
        : renderCalendar(dates, month, selectedDate));
  } else {
    content = `<p>Enter the password to see the upcoming dates & updates.</p>
<p>don't know the password please email us to find out</p>
        <form class="password-form" method="post" action="/dates">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required>
          <button class="button button-primary" type="submit">Show dates</button>
          <p class="form-error" role="alert">${error}</p>
        </form>`;
  }

  return `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="theme-color" content="#fbf8ef">
  <title>Dates | Andover's Pride Nights</title>
  <link rel="stylesheet" href="/src/css/styles.css">
<link rel="stylesheet" href="/src/css/dates.css">
  <link rel="icon" href="https://assets.andoverpridenights.co.uk/images/logos/andover-pride-nights-new-logo.ico" type="image/png">
 <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link
    href="https://fonts.googleapis.com/css2?family=Agrave+Pro:wght@100..700&family=Playwrite+FR+Moderne:wght@100..400&family=Shantell+Sans:ital,wght@0,300..800;1,300..800&display=swap"
    rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Agrave+Pro:wght@100..700&display=swap" rel="stylesheet">

<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  
</head>
<body class="date-page">
  <header class="date-header site-header">
    <a class="wordmark" href="/" aria-label="Andover's Pride Nights home">
      <img class="wordmark-logo" src="https://assets.andoverpridenights.co.uk/images/logos/andover-pride-nights-logo.png" alt="Andover's Pride Nights">
    </a>
 <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-navigation">
      <span class="nav-toggle-label">Menu</span>
      <span class="nav-toggle-icon" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </span>
    </button>
    <nav class="site-nav" id="site-navigation" aria-label="Main navigation">
<a class="nav-link" href="index.html"><svg xmlns="http://www.w3.org/2000/svg" class="nav-svg"
          viewBox="0 0 640 640"><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.-->
          <path
            d="M304 70.1C313.1 61.9 326.9 61.9 336 70.1L568 278.1C577.9 286.9 578.7 302.1 569.8 312C560.9 321.9 545.8 322.7 535.9 313.8L527.9 306.6L527.9 511.9C527.9 547.2 499.2 575.9 463.9 575.9L175.9 575.9C140.6 575.9 111.9 547.2 111.9 511.9L111.9 306.6L103.9 313.8C94 322.6 78.9 321.8 70 312C61.1 302.2 62 287 71.8 278.1L304 70.1zM320 120.2L160 263.7L160 512C160 520.8 167.2 528 176 528L224 528L224 424C224 384.2 256.2 352 296 352L344 352C383.8 352 416 384.2 416 424L416 528L464 528C472.8 528 480 520.8 480 512L480 263.7L320 120.3zM272 528L368 528L368 424C368 410.7 357.3 400 344 400L296 400C282.7 400 272 410.7 272 424L272 528z" />
        </svg>Home</a>
      <a class="nav-link" href="https://andoverpridenights.co.uk/dates"><svg xmlns="http://www.w3.org/2000/svg"
          class="nav-svg"
          viewBox="0 0 640 640"><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.-->
          <path
            d="M216 64C229.3 64 240 74.7 240 88L240 128L400 128L400 88C400 74.7 410.7 64 424 64C437.3 64 448 74.7 448 88L448 128L480 128C515.3 128 544 156.7 544 192L544 480C544 515.3 515.3 544 480 544L160 544C124.7 544 96 515.3 96 480L96 192C96 156.7 124.7 128 160 128L192 128L192 88C192 74.7 202.7 64 216 64zM216 176L160 176C151.2 176 144 183.2 144 192L144 240L496 240L496 192C496 183.2 488.8 176 480 176L216 176zM144 288L144 480C144 488.8 151.2 496 160 496L480 496C488.8 496 496 488.8 496 480L496 288L144 288z" />
        </svg>Dates</a>
      <a class="nav-link" href="https://www.facebook.com/groups/1618357456269886/?ref=share"><svg class="nav-svg"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 640 640"><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.-->
          <path
            d="M576 320C576 178.6 461.4 64 320 64C178.6 64 64 178.6 64 320C64 440 146.7 540.8 258.2 568.5L258.2 398.2L205.4 398.2L205.4 320L258.2 320L258.2 286.3C258.2 199.2 297.6 158.8 383.2 158.8C399.4 158.8 427.4 162 438.9 165.2L438.9 236C432.9 235.4 422.4 235 409.3 235C367.3 235 351.1 250.9 351.1 292.2L351.1 320L434.7 320L420.3 398.2L351 398.2L351 574.1C477.8 558.8 576 450.9 576 320z" />
        </svg>Facebook</a>
      <a class="nav-link" href="https://chat.whatsapp.com/DTv6O6o61bpIRokKMU7D2p"><svg
          xmlns="http://www.w3.org/2000/svg" class="nav-svg"
          viewBox="0 0 640 640"><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.-->
          <path
            d="M476.9 161.1C435 119.1 379.2 96 319.9 96C197.5 96 97.9 195.6 97.9 318C97.9 357.1 108.1 395.3 127.5 429L96 544L213.7 513.1C246.1 530.8 282.6 540.1 319.8 540.1L319.9 540.1C442.2 540.1 544 440.5 544 318.1C544 258.8 518.8 203.1 476.9 161.1zM319.9 502.7C286.7 502.7 254.2 493.8 225.9 477L219.2 473L149.4 491.3L168 423.2L163.6 416.2C145.1 386.8 135.4 352.9 135.4 318C135.4 216.3 218.2 133.5 320 133.5C369.3 133.5 415.6 152.7 450.4 187.6C485.2 222.5 506.6 268.8 506.5 318.1C506.5 419.9 421.6 502.7 319.9 502.7zM421.1 364.5C415.6 361.7 388.3 348.3 383.2 346.5C378.1 344.6 374.4 343.7 370.7 349.3C367 354.9 356.4 367.3 353.1 371.1C349.9 374.8 346.6 375.3 341.1 372.5C308.5 356.2 287.1 343.4 265.6 306.5C259.9 296.7 271.3 297.4 281.9 276.2C283.7 272.5 282.8 269.3 281.4 266.5C280 263.7 268.9 236.4 264.3 225.3C259.8 214.5 255.2 216 251.8 215.8C248.6 215.6 244.9 215.6 241.2 215.6C237.5 215.6 231.5 217 226.4 222.5C221.3 228.1 207 241.5 207 268.8C207 296.1 226.9 322.5 229.6 326.2C232.4 329.9 268.7 385.9 324.4 410C359.6 425.2 373.4 426.5 391 423.9C401.7 422.3 423.8 410.5 428.4 397.5C433 384.5 433 373.4 431.6 371.1C430.3 368.6 426.6 367.2 421.1 364.5z" />
        </svg>Whatsapp</a>
      <a class="nav-cta contact-btn" href="/index.html#contact"><span>Get in touch</span><svg xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 640 640"><!--!Font Awesome Free v7.3.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2026 Fonticons, Inc.-->
          <path
            d="M125.4 128C91.5 128 64 155.5 64 189.4C64 190.3 64 191.1 64.1 192L64 192L64 448C64 483.3 92.7 512 128 512L512 512C547.3 512 576 483.3 576 448L576 192L575.9 192C575.9 191.1 576 190.3 576 189.4C576 155.5 548.5 128 514.6 128L125.4 128zM528 256.3L528 448C528 456.8 520.8 464 512 464L128 464C119.2 464 112 456.8 112 448L112 256.3L266.8 373.7C298.2 397.6 341.7 397.6 373.2 373.7L528 256.3zM112 189.4C112 182 118 176 125.4 176L514.6 176C522 176 528 182 528 189.4C528 193.6 526 197.6 522.7 200.1L344.2 335.5C329.9 346.3 310.1 346.3 295.8 335.5L117.3 200.1C114 197.6 112 193.6 112 189.4z" />
        </svg></a>
    </nav>
  </header>
  <main class="date-main${authenticated ? "" : " password-page-main"}">
    <h1 class="date-heading">Dates</h1>
<p class="date-subheading"> check out Upcoming dates & updates </p>
    <section class="date-boarder${authenticated ? "" : " password-page-panel"}" aria-label="Upcoming dates/changes">${content}</section>
  </main>
<footer class="site-footer date-footer">
    <a class="footer-brand" href="../index.html"><img class="footer-logo"
        src="https://assets.andoverpridenights.co.uk/images/logos/andover-pride-nights-logo.png"
        alt="Andover's Pride Nights"></a>
    <p>A welcoming, inclusive space to connect in Andover.</p>
    <nav class="footer-links" aria-label="Legal">
      <a href="/terms/terms.html">Terms &amp; conditions</a>
      <a href="/terms/privacy-policy.html">Privacy policy</a>
    </nav>
    <span class="footer-age">18+</span>
  </footer>
  <script src="/src/js/navigation.js"></script>
  <script>
    const eventDialog = document.querySelector(".event-dialog");
    if (eventDialog) {
      eventDialog.focus();
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          window.location.href = document.querySelector(".event-dialog-close").href;
        } else if (event.key === "Tab") {
          event.preventDefault();
          document.querySelector(".event-dialog-close").focus();
        }
      });
    }
  </script>
</body>
</html>`;
}

function setSecurityHeaders(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
}

module.exports = async (req, res) => {
  setSecurityHeaders(res);

  const password = process.env.DATES_PAGE_PASSWORD;
  const sessionSecret = process.env.DATES_SESSION_SECRET;

  if (!password || !sessionSecret) {
    res
      .status(503)
      .send(
        "Dates page is not configured. Set DATES_PAGE_PASSWORD and DATES_SESSION_SECRET in Vercel.",
      );
    return;
  }

  if (req.method === "GET") {
    if (!hasValidSession(req, sessionSecret)) {
      res.status(200).send(await renderPage({ authenticated: false }));
      return;
    }

    try {
      const dates = await loadDates();
      const view = req.query && req.query.view === "list" ? "list" : "calendar";
      const requestedMonth =
        req.query && typeof req.query.month === "string"
          ? parseMonth(req.query.month)
          : null;
      const selectedMonth =
        ensureMinimumMonth(requestedMonth) || getDefaultMonth(dates);
      const selectedDate =
        req.query && typeof req.query.date === "string" ? req.query.date : "";

      res.status(200).send(
        await renderPage({
          authenticated: true,
          dates,
          view,
          selectedMonth,
          selectedDate,
        }),
      );
    } catch (error) {
      res.status(502).send(`Could not load dates: ${error.message}`);
    }
    return;
  }

  if (req.method === "POST") {
    const submittedPassword =
      req.body && typeof req.body.password === "string"
        ? req.body.password
        : "";

    if (!isEqual(submittedPassword, password)) {
      res.status(401).send(
        await renderPage({
          authenticated: false,
          error: "That password was not recognised. Please try again.",
        }),
      );
      return;
    }

    const expiresAt = Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS;
    const signature = signSession(expiresAt, sessionSecret);

    res.setHeader(
      "Set-Cookie",
      `${SESSION_COOKIE}=${expiresAt}.${signature}; Path=/dates; Max-Age=${SESSION_DURATION_SECONDS}; HttpOnly; Secure; SameSite=Strict`,
    );
    res.status(303).setHeader("Location", "/dates").end();
    return;
  }

  res.setHeader("Allow", "GET, POST");
  res.status(405).send("Method not allowed");
};
