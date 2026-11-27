#!/usr/bin/env python3
"""AgentHub CLI: reach any agent by its command or name.

  agenthub search sql
  agenthub run review "def add(a, b): return a - b"
  agenthub review "def add(a, b): return a - b"      # shortcut for run
  echo "SELECT *" | agenthub run sql
"""
import argparse, json, os, sys, urllib.parse, urllib.request, urllib.error

BASE = os.getenv("AGENTHUB_URL", "http://localhost:8000").rstrip("/")
COMMANDS = {"search", "info", "run", "benchmark", "deploy", "publish", "-h", "--help"}


def call(method, path, body=None):
    req = urllib.request.Request(
        BASE + "/api" + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            msg = json.load(e).get("detail", e.reason)
        except Exception:
            msg = e.reason
        sys.exit(f"error: {msg}")
    except urllib.error.URLError:
        sys.exit(f"error: cannot reach {BASE}. Start the backend or set AGENTHUB_URL.")


def pct(s):
    return "not benchmarked" if s is None else f"{round(s * 100)}%"


def main():
    if len(sys.argv) > 1 and sys.argv[1] not in COMMANDS:
        sys.argv.insert(1, "run")  # `agenthub review "..."` == `agenthub run review "..."`
    ap = argparse.ArgumentParser(prog="agenthub", description="Run and manage AgentHub agents")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search")
    s.add_argument("query", nargs="?", default="")
    for name in ("info", "benchmark", "deploy"):
        sub.add_parser(name).add_argument("agent", help="command or name")
    r = sub.add_parser("run")
    r.add_argument("agent", help="command or name")
    r.add_argument("input", nargs="*", help="text to send; reads stdin if omitted")
    p = sub.add_parser("publish")
    p.add_argument("--name", required=True)
    p.add_argument("--command", default="")
    p.add_argument("--author", required=True)
    p.add_argument("--description", required=True)
    p.add_argument("--prompt-file", required=True)
    p.add_argument("--tags", default="")
    p.add_argument("--model", default="claude-sonnet-4-6")
    a = ap.parse_args()

    if a.cmd == "search":
        for x in call("GET", "/agents?q=" + urllib.parse.quote(a.query)):
            print(f"{x['command']:<14} {x['name']:<18} {pct(x['best_score']):<16} {x['description']}")
    elif a.cmd == "info":
        x = call("GET", f"/agents/{a.agent}")["agent"]
        print(
            f"{x['name']} v{x['version']} by {x['author']}\ncommand: {x['command']}\nmodel: {x['model']}\n"
            f"tags: {', '.join(x['tags'])}\nbenchmark: {pct(x['best_score'])}\n\n{x['description']}"
        )
    elif a.cmd == "run":
        text = " ".join(a.input) if a.input else sys.stdin.read()
        if not text.strip():
            sys.exit("error: give some input or pipe it in")
        res = call("POST", f"/agents/{a.agent}/run", {"input": text})
        print(res["output"])
        if res["runner"] == "mock":
            print("(offline mock runner: set ANTHROPIC_API_KEY on the server)", file=sys.stderr)
    elif a.cmd == "benchmark":
        b = call("POST", f"/agents/{a.agent}/benchmark")
        print(f"{b['suite']}: {b['passed']}/{b['total']} ({pct(b['score'])}, {b['runner']} runner)")
    elif a.cmd == "deploy":
        d = call("POST", f"/agents/{a.agent}/deploy")
        print(f"live at POST {BASE}/api/run/{d['endpoint']}")
    elif a.cmd == "publish":
        body = dict(
            name=a.name,
            command=a.command,
            author=a.author,
            description=a.description,
            system_prompt=open(a.prompt_file).read(),
            model=a.model,
            tags=[t.strip() for t in a.tags.split(",") if t.strip()],
        )
        x = call("POST", "/agents", body)
        print(f"published. run it with: agenthub run {x['command']} \"...\"")


if __name__ == "__main__":
    main()
