import os, re, time, secrets
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import Column, JSON
from sqlmodel import SQLModel, Field, Session, create_engine, select

engine = create_engine("sqlite:///agenthub.db", connect_args={"check_same_thread": False})


class Agent(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    slug: str = Field(index=True, unique=True)
    command: str = Field(default="", index=True)
    name: str
    description: str
    author: str
    version: str = "0.1.0"
    model: str = "claude-sonnet-4-6"
    system_prompt: str
    tags: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    repo_url: str = ""
    stars: int = 0
    best_score: Optional[float] = None
    created_at: float = Field(default_factory=time.time)


class BenchmarkRun(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    agent_id: int = Field(foreign_key="agent.id", index=True)
    suite: str
    score: float
    passed: int
    total: int
    runner: str
    details: list = Field(default_factory=list, sa_column=Column(JSON))
    created_at: float = Field(default_factory=time.time)


class Deployment(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    agent_id: int = Field(foreign_key="agent.id", index=True)
    endpoint: str = Field(index=True, unique=True)
    created_at: float = Field(default_factory=time.time)


class Comment(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    agent_id: int = Field(foreign_key="agent.id", index=True)
    author: str
    body: str
    created_at: float = Field(default_factory=time.time)


class AgentIn(BaseModel):
    name: str
    command: str = ""
    description: str
    author: str
    system_prompt: str
    model: str = "claude-sonnet-4-6"
    version: str = "0.1.0"
    tags: list[str] = []
    repo_url: str = ""


class RunIn(BaseModel):
    input: str


class CommentIn(BaseModel):
    author: str
    body: str


# ---------- Runner: real model if ANTHROPIC_API_KEY is set, else offline mock ----------
def run_agent(agent: Agent, prompt: str) -> tuple[str, str]:
    if os.getenv("ANTHROPIC_API_KEY"):
        try:
            import anthropic
            msg = anthropic.Anthropic().messages.create(
                model=agent.model, max_tokens=512, system=agent.system_prompt,
                messages=[{"role": "user", "content": prompt}])
            return msg.content[0].text, "anthropic"
        except Exception as e:  # surface the failure instead of hiding it
            return f"[runner error] {e}", "anthropic"
    m = re.search(r"(\d+)\s*([*+\-])\s*(\d+)", prompt)
    if m:
        a, op, b = int(m[1]), m[2], int(m[3])
        return str({"*": a * b, "+": a + b, "-": a - b}[op]), "mock"
    m = re.search(r"reply with the word (\w+)", prompt, re.I)
    if m:
        return m[1], "mock"
    return f"(mock) {prompt}", "mock"


SUITES = {
    "basics-v1": [
        ("What is 12*7? Answer with the number only.", "84"),
        ("What is the capital of France? One word.", "paris"),
        ("Reverse the word 'agent'.", "tnega"),
        ("Reply with the word OK", "ok"),
        ("Is 17 prime? Answer yes or no.", "yes"),
    ],
    "reasoning-v1": [
        ("What is 25 + 17? Answer with the number only.", "42"),
        ("What is 100 - 37? Answer with the number only.", "63"),
        ("Reply with the word VALID", "valid"),
        ("What is 9 * 9? Answer with the number only.", "81"),
    ],
    "coding-v1": [
        ("What is 2 * 1024? Answer with the number only.", "2048"),
        ("Reply with the word PASS", "pass"),
        ("What is 64 - 16? Answer with the number only.", "48"),
    ],
}

app = FastAPI(title="AgentHub", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "agent"


def find(s: Session, ref: str) -> Optional[Agent]:
    """Look an agent up by its command or its name slug."""
    ref = slugify(ref)
    return (s.exec(select(Agent).where(Agent.command == ref)).first()
            or s.exec(select(Agent).where(Agent.slug == ref)).first())


def _execute_benchmark(s: Session, a: Agent, suite: str = "basics-v1") -> BenchmarkRun:
    """Run a benchmark suite against an agent and persist the score."""
    details, runner = [], "mock"
    for prompt, expected in SUITES[suite]:
        out, runner = run_agent(a, prompt)
        details.append({"prompt": prompt, "output": out, "passed": expected in out.lower()})
    passed = sum(d["passed"] for d in details)
    run = BenchmarkRun(agent_id=a.id, suite=suite, score=passed / len(details), passed=passed,
                       total=len(details), runner=runner, details=details)
    a.best_score = max(a.best_score or 0, run.score)
    s.add_all([run, a]); s.commit(); s.refresh(run)
    return run


@app.on_event("startup")
def startup():
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        if not s.exec(select(Agent)).first():
            for n, cmd, d, a, p, t, stars in [
                ("Code Reviewer", "review", "Reviews diffs and flags bugs, style issues and missing tests.", "agenthub",
                 "You are a meticulous senior engineer. Review code and list concrete issues.", ["code", "review"], 42),
                ("Research Scout", "scout", "Finds sources on a topic and summarizes agreement and disagreement.", "agenthub",
                 "You are a research assistant. Cite sources and separate facts from opinion.", ["research", "summarization"], 31),
                ("SQL Helper", "sql", "Turns plain-English questions into safe, readable SQL.", "agenthub",
                 "You write correct, read-only SQL and explain each clause briefly.", ["data", "sql"], 28),
                ("Unit Test Writer", "testgen", "Generates clean pytest and vitest unit tests with edge cases.", "community",
                 "You write concise, high-coverage unit tests covering boundary conditions and failure modes.", ["code", "testing"], 19),
                ("DocuBot", "docs", "Turns codebases and APIs into crisp READMEs, docstrings, and examples.", "community",
                 "You are a technical writer. Produce clear, example-driven documentation.", ["docs", "summarization"], 15),
                ("Security Auditor", "sec", "Scans snippets for injection, auth flaws, and secret leaks.", "oss-sec",
                 "You are an application security engineer. Identify vulnerabilities and give minimal remediations.", ["security", "code"], 37),
            ]:
                s.add(Agent(slug=slugify(n), command=cmd, name=n, description=d, author=a, system_prompt=p, tags=t, stars=stars))
            s.commit()
        for agent in s.exec(select(Agent)).all():
            if agent.best_score is None:
                _execute_benchmark(s, agent, "basics-v1")


@app.get("/api/suites")
def list_suites():
    return {k: len(v) for k, v in SUITES.items()}


@app.get("/api/stats")
def hub_stats():
    with Session(engine) as s:
        agents = s.exec(select(Agent)).all()
        runs = s.exec(select(BenchmarkRun)).all()
        deps = s.exec(select(Deployment)).all()
        return {
            "agents": len(agents),
            "benchmarks": len(runs),
            "deployments": len(deps),
            "stars": sum(a.stars for a in agents),
            "deployed_agent_ids": list({d.agent_id for d in deps}),
        }


@app.get("/api/agents")
def list_agents(q: str = "", tag: str = "", sort: str = "stars"):
    with Session(engine) as s:
        agents = s.exec(select(Agent)).all()
    if q:
        ql = q.lower()
        agents = [a for a in agents if ql in " ".join([a.name, a.command, a.description, a.author, *a.tags]).lower()]
    if tag:
        agents = [a for a in agents if tag in a.tags]
    key = {"stars": lambda a: -a.stars, "score": lambda a: -(a.best_score or 0), "new": lambda a: -a.created_at}
    return sorted(agents, key=key.get(sort, key["stars"]))


@app.post("/api/agents", status_code=201)
def publish(body: AgentIn):
    slug = slugify(body.name)
    cmd = slugify(body.command or body.name)
    with Session(engine) as s:
        if find(s, slug) or find(s, cmd):
            raise HTTPException(409, f"The name or command '{cmd}' is taken. Choose another.")
        data = body.model_dump(); data["command"] = cmd
        a = Agent(slug=slug, **data)
        s.add(a); s.commit(); s.refresh(a)
        _execute_benchmark(s, a, "basics-v1")
        s.refresh(a)
        return a


@app.get("/api/agents/{slug}")
def get_agent(slug: str):
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        runs = s.exec(select(BenchmarkRun).where(BenchmarkRun.agent_id == a.id)
                      .order_by(BenchmarkRun.created_at.desc())).all()
        deps = s.exec(select(Deployment).where(Deployment.agent_id == a.id)).all()
        return {"agent": a, "benchmarks": runs, "deployments": deps}


@app.post("/api/agents/{slug}/star")
def star(slug: str):
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        a.stars += 1; s.add(a); s.commit(); s.refresh(a)
        return a


@app.post("/api/agents/{slug}/benchmark")
def benchmark(slug: str, suite: str = "basics-v1"):
    if suite not in SUITES:
        raise HTTPException(400, f"Unknown suite. Available: {', '.join(SUITES)}")
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        return _execute_benchmark(s, a, suite)


@app.post("/api/agents/{slug}/deploy", status_code=201)
def deploy(slug: str):
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        d = Deployment(agent_id=a.id, endpoint=f"{a.slug}-{secrets.token_hex(3)}")
        s.add(d); s.commit(); s.refresh(d)
        return d


@app.post("/api/run/{endpoint}")
def run_deployed(endpoint: str, body: RunIn):
    with Session(engine) as s:
        d = s.exec(select(Deployment).where(Deployment.endpoint == endpoint)).first()
        if not d:
            raise HTTPException(404, "Deployment not found")
        out, runner = run_agent(s.get(Agent, d.agent_id), body.input)
        return {"output": out, "runner": runner}


@app.post("/api/agents/{slug}/run")
def run_direct(slug: str, body: RunIn):
    """Run an agent straight from its command or name (used by the CLI)."""
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, f"No agent with command or name '{slug}'")
        out, runner = run_agent(a, body.input)
        return {"agent": a.slug, "output": out, "runner": runner}


@app.get("/api/agents/{slug}/comments")
def list_comments(slug: str):
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        return s.exec(select(Comment).where(Comment.agent_id == a.id)
                      .order_by(Comment.created_at.desc())).all()


@app.post("/api/agents/{slug}/comments", status_code=201)
def add_comment(slug: str, body: CommentIn):
    if not body.author.strip() or not body.body.strip():
        raise HTTPException(400, "Author and comment body are required")
    with Session(engine) as s:
        a = find(s, slug)
        if not a:
            raise HTTPException(404, "Agent not found")
        c = Comment(agent_id=a.id, author=body.author.strip(), body=body.body.strip())
        s.add(c); s.commit(); s.refresh(c)
        return c


_frontend_dist = os.path.join(os.path.dirname(__file__), "..", "frontend", "dist")
if os.path.isdir(_frontend_dist):
    app.mount("/", StaticFiles(directory=_frontend_dist, html=True), name="frontend")
