import { LANGUAGES, MESSAGES } from "./messages.js";

const RACERS = 10;
const LOG_LINES = 40;
const $ = (id) => document.getElementById(id);

let language = pickLanguage();
let workshop = { timeZone: "America/New_York", daysAhead: 30, services: [] };
let openings = [];
let chosen = null; // the chosen start time
let busy = false;
let latestLoad = 0; // number of the newest list of times, so that a slow old reply is ignored
let say = () => ""; // builds the message again when the language changes
const log = [];

/** The address wins, then the last choice, then English. */
function pickLanguage() {
  const wanted = new URLSearchParams(location.search).get("lang") ?? localStorage.getItem("language");
  return Object.hasOwn(MESSAGES, wanted ?? "") ? wanted : "en";
}

const text = (key, values = {}) => MESSAGES[language][key].replace(/\{(\w+)\}/g, (_, name) => values[name]);

const format = (time, options) =>
  new Intl.DateTimeFormat(document.documentElement.lang, { timeZone: workshop.timeZone, ...options }).format(
    new Date(time),
  );

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/** Call the API and show the request and the reply on the page. */
async function call(method, path, { body, headers = {}, quiet = false } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { ...headers, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const reply = await response.json();
  if (!quiet) {
    log.unshift(
      [
        `${method} /api${path}`,
        ...(body ? [JSON.stringify(body)] : []),
        `→ ${response.status}`,
        JSON.stringify(reply, null, 2),
      ].join("\n"),
    );
    showLog();
  }
  return { status: response.status, body: reply };
}

function showLog() {
  log.length = Math.min(log.length, LOG_LINES);
  $("traffic").textContent = log.join("\n\n");
  $("traffic").scrollTop = 0;
}

const requestBooking = (start, quiet) =>
  call("POST", "/appointments", {
    body: { service: $("service").value, start },
    headers: { "Idempotency-Key": crypto.randomUUID() },
    quiet,
  });

const requestCancel = ({ id, code }, quiet) =>
  call("DELETE", `/appointments/${id}`, { headers: { Authorization: `Bearer ${code}` }, quiet });

/** The visitor's own appointments stay in this browser, with the codes that can cancel them. */
const mine = {
  read: () => JSON.parse(localStorage.getItem("appointments") ?? "[]").filter((a) => Date.parse(a.start) > Date.now()),
  write: (list) => localStorage.setItem("appointments", JSON.stringify(list)),
};

async function loadOpenings(quiet = false) {
  const number = ++latestLoad;
  const query = new URLSearchParams({ service: $("service").value, date: $("date").value });
  const { status, body } = await call("GET", `/openings?${query}`, { quiet });
  if (number !== latestLoad) return;
  if (status !== 200) return explain({ status }); // keep the times already on the page
  openings = body.openings;
  if (!openings.some((opening) => opening.start === chosen)) chosen = null;
  showOpenings();
}

function showOpenings() {
  const buttons = openings.map(({ start }) => {
    const button = element("button", {
      type: "button",
      textContent: format(start, { hour: "numeric", minute: "2-digit" }),
      ariaPressed: String(start === chosen),
    });
    button.addEventListener("click", () => {
      chosen = start;
      for (const other of $("times").children) other.ariaPressed = String(other === button);
      updateActions();
    });
    return button;
  });
  $("times").replaceChildren(...(buttons.length ? buttons : [element("p", { textContent: text("noTimes") })]));
  updateActions();
}

function updateActions() {
  $("book").disabled = $("race").disabled = busy || !chosen;
}

function tell(builder) {
  say = builder;
  $("message").textContent = say();
}

/** Run one action at a time, then refresh the times without hiding its replies in the log. */
async function act(action) {
  if (busy) return;
  busy = true;
  updateActions();
  try {
    await action();
    await loadOpenings(true);
  } catch {
    tell(() => text("error"));
  }
  busy = false;
  updateActions();
  showMine();
}

const explain = ({ status }) => tell(() => text(status === 409 ? "taken" : status === 429 ? "tooMany" : "error"));

const bookOne = () =>
  act(async () => {
    const reply = await requestBooking(chosen);
    if (reply.status !== 201) return explain(reply);
    mine.write([...mine.read(), reply.body]);
    tell(() => text("booked", { mechanic: reply.body.mechanic }));
  });

/** Ten different requests for the same time, all at once. The test appointments are then cancelled. */
const bookTenAtOnce = () =>
  act(async () => {
    const free = openings.find((opening) => opening.start === chosen).freeMechanics;
    const replies = await Promise.all(Array.from({ length: RACERS }, () => requestBooking(chosen, true)));
    const booked = replies.filter((reply) => reply.status === 201);
    const taken = replies.filter((reply) => reply.status === 409);
    await Promise.all(booked.map((reply) => requestCancel(reply.body, true)));

    const lines = replies.map(({ status, body }) => `→ ${status} ${body.mechanic ?? body.error.code}`);
    log.unshift([`${RACERS} × POST /api/appointments`, ...lines].join("\n"));
    showLog();
    if (booked.length + taken.length < RACERS) {
      return explain(replies.find((reply) => ![201, 409].includes(reply.status)));
    }
    tell(() => text("raced", { total: RACERS, booked: booked.length, taken: taken.length, free }));
  });

const cancelOne = (appointment) =>
  act(async () => {
    const reply = await requestCancel(appointment);
    // 404: the demo was reset during the night, so there is nothing left to cancel.
    if (![200, 404].includes(reply.status)) return explain(reply);
    mine.write(mine.read().filter(({ id }) => id !== appointment.id));
    tell(() => text("cancelled"));
  });

function showMine() {
  const items = mine.read().map((appointment) => {
    const when = format(appointment.start, { dateStyle: "medium", timeStyle: "short" });
    const name = text(appointment.service);
    const cancel = element("button", { type: "button", textContent: text("cancel"), disabled: busy });
    cancel.ariaLabel = `${text("cancel")}: ${name}, ${when}`;
    cancel.addEventListener("click", () => cancelOne(appointment));
    return element("li", {}, element("span", { textContent: `${name} · ${when} · ${appointment.mechanic}` }), cancel);
  });
  $("mine").replaceChildren(...(items.length ? items : [element("li", { textContent: text("none") })]));
}

function showPage() {
  document.documentElement.lang = language === "zh" ? "zh-Hans" : language;
  document.title = `Daybook · ${text("title")}`;
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = text(node.dataset.text);
  for (const node of document.querySelectorAll("[data-label]")) node.ariaLabel = text(node.dataset.label);
  const service = $("service").value;
  $("service").replaceChildren(
    ...workshop.services.map(({ id, minutes }) => new Option(text("option", { name: text(id), minutes }), id)),
  );
  if (service) $("service").value = service;
  showOpenings();
  showMine();
  $("message").textContent = say();
}

async function start() {
  $("language").append(...Object.entries(LANGUAGES).map(([code, name]) => new Option(name, code)));
  $("language").value = language;
  $("language").addEventListener("change", (event) => {
    language = event.target.value;
    localStorage.setItem("language", language);
    const address = new URL(location.href);
    address.searchParams.set("lang", language);
    history.replaceState(null, "", address);
    showPage();
  });
  $("service").addEventListener("change", () => loadOpenings());
  $("date").addEventListener("change", () => loadOpenings());
  $("book").addEventListener("click", bookOne);
  $("race").addEventListener("click", bookTenAtOnce);
  showPage();

  const { status, body } = await call("GET", "/services");
  if (status !== 200) return explain({ status });
  workshop = body;
  showPage();
  const day = (ahead) =>
    new Date(Date.now() + ahead * 86_400_000).toLocaleDateString("sv", { timeZone: workshop.timeZone });
  $("date").min = day(0);
  $("date").max = day(workshop.daysAhead);
  // Start on the first day with free times: the workshop may be closed today.
  for (let ahead = 0; ahead <= 4 && !openings.length; ahead++) {
    $("date").value = day(ahead);
    await loadOpenings();
  }
}

start().catch(() => tell(() => text("error")));
