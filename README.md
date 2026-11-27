# AgentHub

Open-source hub to share, discover, benchmark, compare, and deploy reusable AI agents.
React (Vite) frontend, FastAPI + SQLModel (SQLite) backend.

## Run
```bash
# backend (also serves the built UI at http://127.0.0.1:8000/)
pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --reload

# frontend dev server (optional)
cd frontend && npm install && npm run dev   # http://localhost:5173
```

Set `ANTHROPIC_API_KEY` to benchmark and run agents on a real model. Without it, an offline mock runner is used so the flow works end to end.

## Command line
```bash
pip install ./cli                      # installs the `agenthub` command
agenthub search sql
agenthub run review "def add(a, b): return a - b"
agenthub review "def add(a, b): return a - b"   # shortcut
echo "top 5 customers by revenue" | agenthub run sql
agenthub publish --name "My Agent" --command mine --author me --description "..." --prompt-file prompt.txt
```
