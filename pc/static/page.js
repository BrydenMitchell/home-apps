const $ = id => document.getElementById(id)
const NAMES = {windows: "Windows", ubuntu: "AI mode"}
let drawn = ""

function describe(s) {
  if (s.goal === "off") {
    if (s.stage === "waiting") return ["Waiting for the AI to finish", "Then the PC shuts down."]
    if (s.seconds > 0) return [`Shutting down in ${s.seconds} seconds`, "The PC shows a countdown, so whoever is using it can cancel."]
    return ["Shutting down the PC", ""]
  }
  if (s.goal) {
    const to = NAMES[s.goal]
    if (s.stage === "waking") return ["Waking the PC", to ? `Then it goes to ${to}. This can take a few minutes.` : "This can take a minute."]
    if (s.stage === "waiting") return ["Waiting for the AI to finish", `Then the PC switches to ${to}.`]
    if (s.stage === "restarting") return [`Restarting into ${to}`, "This takes about a minute."]
    if (s.seconds > 0) return [`Switching to ${to} in ${s.seconds} seconds`, "The PC shows a countdown, so whoever is using it can cancel."]
    return [to ? `Switching to ${to}` : "Waking the PC", ""]
  }
  if (s.os === "windows") return ["The PC is in Windows", "The coding model isn't available right now."]
  if (s.os === "ubuntu") return ["The PC is in AI mode", s.busy ? "The AI is working. Switching now cuts its answer off." : "The coding model is available."]
  return ["The PC is off", "Or it can't be reached."]
}

function choices(s) {
  if (s.goal) return s.stage === "restarting" ? [] : [["cancel", "Cancel"]]
  if (s.os === "windows") return [["ubuntu", "Switch to AI mode"], ["off", "Shut down"]]
  if (s.os === "ubuntu") return [["windows", "Switch to Windows"], ["off", "Shut down"]]
  return [["windows", "Wake into Windows"], ["ubuntu", "Wake into AI mode"]]
}

function draw(s) {
  const [now, more] = describe(s)
  if ($("now").textContent !== now) $("now").textContent = now
  if ($("more").textContent !== more) $("more").textContent = more
  $("pc").className = s.goal ? "busy " + s.os : s.os
  $("problem").hidden = !s.problem
  $("problem").textContent = s.problem
  const list = choices(s), key = JSON.stringify(list)
  if (key === drawn) return
  drawn = key
  $("choices").replaceChildren(...list.map(([to, label], i) => {
    const b = document.createElement("button")
    b.textContent = label
    if (i || to === "cancel") b.className = "second"
    b.addEventListener("click", () => {
      if (to !== "off" || b.dataset.sure) return ask(to)
      // A stray tap must not shut the PC down
      b.dataset.sure = "yes"
      b.textContent = "Tap again to shut down"
      setTimeout(() => { delete b.dataset.sure; b.textContent = label }, 4000)
    })
    return b
  }))
}

async function ask(to) {
  for (const b of $("choices").children) b.disabled = true
  drawn = ""
  try {
    const r = await fetch("/switch", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({to})})
    const s = await r.json()
    if (r.ok) return draw(s)
    await look()
    $("problem").textContent = s.error
    $("problem").hidden = false
  } catch { lost() }
}

function lost() {
  drawn = ""
  $("pc").className = ""
  $("now").textContent = "The switch isn't answering"
  $("more").textContent = "Check that you're on the home network or the VPN."
  $("choices").replaceChildren()
}

async function look() {
  try {
    const r = await fetch("/state")
    if (!r.ok) throw r
    draw(await r.json())
  } catch { lost() }
}

look()
setInterval(() => document.hidden || look(), 1500)
document.addEventListener("visibilitychange", () => document.hidden || look())
