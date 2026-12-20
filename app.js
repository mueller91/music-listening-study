// Two-cohort listening study. Each participant hears every clip once, as version A (original) or B (controlled),
// according to a counterbalanced list; clip order is shuffled per participant. No feedback until the end.
{
const VERSION = 2, MIN_LISTEN = 5;   // seconds before the answer buttons unlock (or the clip's end)
const $ = id => document.getElementById(id);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem("mls_" + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem("mls_" + k, JSON.stringify(v)); } catch {} },
};
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, "0")).join("");
function rng(seed) { let s = parseInt(seed.slice(0, 8), 16) || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }

let S = store.get("state");
if (S && S.v !== VERSION) S = null;   // progress from an older stimulus set: start over
let clips = [], audio = new Audio(), trialStart = 0, listened = 0, plays = 0, timer = null;
audio.preload = "auto";

function send(rows) {
  const q = (store.get("queue") || []).concat(rows);
  store.set("queue", q);
  if (!window.STUDY_ENDPOINT || !q.length) return;
  fetch(window.STUDY_ENDPOINT, { method: "POST", mode: "no-cors", keepalive: true,
    headers: { "Content-Type": "text/plain" }, body: JSON.stringify(q) })
    .then(() => store.set("queue", []))
    .catch(() => {});  // stays queued, retried with the next answer
}

function show(id) { for (const s of ["welcome", "trial", "done"]) $(s).hidden = s !== id; }

function load(i) {
  const c = S.order[i];
  const v = clips.find(x => x.id === c.id).a0 === (S.list === 0) ? "a" : "b";
  c.v = v;
  audio.src = `audio/${c.id}_${v}.mp3?v=${VERSION}`;   // new stimulus set reuses file names: bust the cache
  listened = 0; plays = 0; trialStart = performance.now();
  $("k").textContent = i + 1; $("n").textContent = S.order.length;
  $("bar").style.width = (100 * i / S.order.length) + "%";
  $("real").disabled = $("ai").disabled = true;
  $("play").textContent = "Play"; $("play").classList.remove("on");
  $("hint").textContent = `Listen for at least ${MIN_LISTEN} seconds, then decide.`;
}

function unlock() { $("real").disabled = $("ai").disabled = false; $("hint").textContent = "Real or fake?"; }

audio.addEventListener("timeupdate", () => {
  listened = Math.max(listened, audio.currentTime);
  if (listened >= Math.min(MIN_LISTEN, (audio.duration || 99) - 0.2)) unlock();
});
audio.addEventListener("ended", () => { unlock(); $("play").textContent = "Play again"; $("play").classList.remove("on"); });

$("play").addEventListener("click", () => {
  if (!audio.paused) { audio.pause(); $("play").textContent = "Play"; $("play").classList.remove("on"); return; }
  if (audio.ended) audio.currentTime = 0;
  plays++;
  audio.play().then(() => { $("play").textContent = "Pause"; $("play").classList.add("on"); }).catch(() => {});
});

function answer(fake) {
  const i = S.i, c = S.order[i], clip = clips.find(x => x.id === c.id);
  audio.pause();
  const correct = fake === !clip.real;
  S.answers.push(correct);
  send([{ pid: S.pid, src: S.src, list: S.list, hp: S.hp, v: VERSION, trial: i + 1, clip: c.id, cohort: c.v.toUpperCase(),
          answer: fake ? "ai" : "real", truth: clip.real ? "real" : "ai", correct,
          rt_ms: Math.round(performance.now() - trialStart), listened_s: +listened.toFixed(2), plays,
          ua: navigator.userAgent.slice(0, 160), ts: new Date().toISOString() }]);
  S.i++; store.set("state", S);
  if (S.i >= S.order.length) return finish();
  load(S.i);
  $("play").click();   // autoplay the next clip (allowed: we are inside a click handler)
}
$("real").addEventListener("click", () => answer(false));
$("ai").addEventListener("click", () => answer(true));

function finish() {
  show("done");
  $("score").textContent = S.answers.filter(Boolean).length;
  $("total").textContent = S.answers.length;
  send([]);
  if (S.fb) { $("fbform").hidden = true; $("debrief").hidden = false; }
  $("sendstate").textContent = window.STUDY_ENDPOINT ? "" : "(Test mode: answers were not sent.)";
}

// Optional free text, asked before the debrief so the explanation does not prime the answer. The results sheet caps
// each cell at 200 characters, so the text goes out in chunks (trial fb1, fb2, ...); a leading =+-@ is escaped so the
// sheet never reads it as a formula.
function feedback(text) {
  text = text.trim().slice(0, 1000);
  if (text) {
    const rows = [];
    for (let k = 0; k * 190 < text.length; k++) {
      let part = text.slice(k * 190, (k + 1) * 190);
      if (/^[=+\-@]/.test(part)) part = "'" + part;
      rows.push({ pid: S.pid, src: S.src, list: S.list, hp: S.hp, v: VERSION, trial: "fb" + (k + 1), answer: part,
                  ts: new Date().toISOString() });
    }
    send(rows);
  }
  S.fb = true; store.set("state", S);
  $("fbform").hidden = true; $("debrief").hidden = false;
}
$("fbform").addEventListener("submit", e => { e.preventDefault(); feedback($("fb").value); });
$("fbskip").addEventListener("click", () => feedback(""));

$("startform").addEventListener("submit", e => {
  e.preventDefault();
  const pid = rid(), r = rng(pid);
  const order = clips.map(c => ({ id: c.id }));
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const src = (new URLSearchParams(location.search).get("src") || "direct").replace(/[^\w-]/g, "").slice(0, 32);
  S = { v: VERSION, pid, src, list: Math.floor(r() * 2), hp: new FormData(e.target).get("hp"), order, i: 0, answers: [] };
  store.set("state", S);
  show("trial"); load(0);
});

fetch("clips.json?v=6").then(r => r.json()).then(c => {
  clips = c;
  send([]);  // flush anything left from an interrupted session
  if (S && S.i >= S.order.length) finish();
  else if (S) { show("trial"); load(S.i); }
  else show("welcome");
});
}
