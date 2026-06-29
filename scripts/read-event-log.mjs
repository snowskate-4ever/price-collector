import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const extId = "afmdghlmcoigjiafmpiemghahlnmmpmc";
const logPath = path.join(
  os.homedir(),
  "AppData/Local/Google/Chrome/User Data/Default/Local Extension Settings",
  extId,
  "000003.log",
);

if (!fs.existsSync(logPath)) {
  console.error("Log file not found:", logPath);
  process.exit(1);
}

const data = fs.readFileSync(logPath);
const text = data.toString("utf8");
const start = text.lastIndexOf("[{");
const end = text.lastIndexOf("}]") + 2;
if (start < 0 || end <= start) {
  console.error("eventLog array not found");
  process.exit(1);
}

const entries = JSON.parse(text.slice(start, end));
console.log(`Entries: ${entries.length}\n`);
for (const e of entries.slice(0, 20)) {
  const level = String(e.level || "").toUpperCase().padEnd(5);
  const at = String(e.at || "").slice(0, 19);
  console.log(`${level} ${at} | ${e.message || ""}`);
  if (e.detail) {
    console.log(`      ${e.detail}`);
  }
}
