import json
import os
import re
import sys

ext_id = "afmdghlmcoigjiafmpiemghahlnmmpmc"
base = os.path.join(
    os.environ["LOCALAPPDATA"],
    r"Google\Chrome\User Data\Default\Local Extension Settings",
    ext_id,
)
log_path = os.path.join(base, "000003.log")

if not os.path.isfile(log_path):
    print(f"Log file not found: {log_path}", file=sys.stderr)
    sys.exit(1)

with open(log_path, "rb") as f:
    data = f.read()

text = data.decode("utf-8", errors="replace")
start = text.rfind("[{")
end = text.rfind("}]") + 2
if start < 0 or end <= start:
    print("eventLog array not found", file=sys.stderr)
    sys.exit(1)

entries = json.loads(text[start:end])
print(f"Entries: {len(entries)}\n")
for e in entries[:20]:
    level = str(e.get("level", "")).upper()
    at = str(e.get("at", ""))[:19]
    msg = e.get("message", "")
    detail = e.get("detail", "")
    print(f"{level:5} {at} | {msg}")
    if detail:
        print(f"      {detail}")
