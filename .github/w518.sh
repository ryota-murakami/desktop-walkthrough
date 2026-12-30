# Runs W518 alone, 20 times over, while every core is busy. $1 = "unnamed": the Clear banner has no name in the page
set -e
node -e '
const fs = require("fs")
let w = fs.readFileSync("hud-tests/acting/Wiring.swift", "utf8")
const at = w.indexOf("            [phaseAtRest"), end = w.indexOf("phaseLiquidGlass]", at) + "phaseLiquidGlass]".length
w = w.slice(0, at) + "            [phaseUITerm], []" + w.slice(end)
fs.writeFileSync("hud-tests/acting/Wiring.swift", w)
let t = fs.readFileSync("hud-tests/acting/UITermTests.swift", "utf8")
const from = t.indexOf("        report.test(\"W518\""), to = t.indexOf("        // Value: protects=issue 362: the icon has its name up to")
const head = t.slice(0, t.indexOf("        // Value: protects=issue 356: off as installed"))
fs.writeFileSync("hud-tests/acting/UITermTests.swift", (head + "        for _ in 1..." + (process.argv[3] || 5) + " {\n" + t.slice(from, to) + "        }\n    }\n}\n").replace(/^.*expect\.equal\(icon\?.*$/gm, ""))
if (process.argv[1] === "unnamed") {
  const p = "explainer/effects.html"
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("\x27Clear banner\x27: \x27.banner .strip\x27, ", ""))
}
' "${1:-named}" "${2:-0}" "${3:-5}"
export HUD_LIBRARY=/tmp/hudlib-w518
scripts/hud-library --keep acting > /dev/null
[ "${2:-0}" = 0 ] || for i in $(seq 1 "$2"); do (while :; do :; done) & done
trap 'kill $(jobs -p) 2>/dev/null' EXIT
scripts/hud-acting-check --no-screen --part 1/2 2>&1 | grep -v "✓ [SR]" | sed -E 's/\(at .*window [0-9]+\)/(place)/' | sort | uniq -c | cut -c1-420
