import { useEffect, useState, useCallback, useRef } from "react";

async function api(path, opts = {}) {
  const r = await fetch("/api" + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  if (!r.ok) {
    throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  }
  return r.json();
}

const pct = (s) => (s == null ? "Unrated" : Math.round(s * 100) + "%");
const scoreClass = (s) =>
  s == null ? "score-none" : s >= 0.8 ? "score-good" : "score-amber";
const initials = (str = "A") =>
  str
    .split(/[\s_-]+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("") || "A";

function CopyBtn({ text, label = "Copy", className = "btn btn-sm" }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(text);
        setOk(true);
        setTimeout(() => setOk(false), 1400);
      }}
    >
      {ok ? "Copied!" : label}
    </button>
  );
}

function QuickTerminal() {
  const [cmd, setCmd] = useState('review "What is 12*7?"');
  const [out, setOut] = useState("");
  const [meta, setMeta] = useState("");
  const [busy, setBusy] = useState(false);

  const runCmd = async (raw) => {
    const text = (raw ?? cmd).trim();
    if (!text) return;
    setBusy(true);
    setOut("");
    setMeta("");
    const stages = text.split("|").map((s) => s.trim()).filter(Boolean);
    const first = stages[0].replace(/^agenthub\s+/, "").replace(/^run\s+/, "");
    const match = first.match(/^(\S+)\s+([\s\S]+)$/);
    if (!match) {
      setOut('Usage: <command> "<prompt>" [| <command2>]');
      setBusy(false);
      return;
    }
    let currentInput = match[2].replace(/^["']|["']$/g, "");
    const pipeline = [
      match[1],
      ...stages.slice(1).map((s) => s.replace(/^agenthub\s+/, "").replace(/^run\s+/, "").split(/\s+/)[0]),
    ];
    const logs = [];
    const t0 = performance.now();
    try {
      let lastRunner = "mock";
      for (let i = 0; i < pipeline.length; i++) {
        const res = await api(`/agents/${encodeURIComponent(pipeline[i])}/run`, {
          method: "POST",
          body: JSON.stringify({ input: currentInput }),
        });
        lastRunner = res.runner;
        currentInput = res.output;
        logs.push(pipeline.length > 1 ? `[${i + 1}/${pipeline.length}] ${res.agent} → ${res.output}` : res.output);
      }
      const ms = Math.round(performance.now() - t0);
      setOut(logs.join("\n"));
      setMeta(`${pipeline.join(" | ")} · ${lastRunner} runner · ${ms}ms`);
    } catch (e) {
      setOut(`error: ${e.message}`);
    }
    setBusy(false);
  };

  return (
    <div className="quick-cli">
      <div className="quick-cli-head">
        <div className="dots"><i /><i /><i /></div>
        <span className="mono">{meta || "Interactive Command Runner"}</span>
      </div>
      <form className="quick-cli-form" onSubmit={(e) => { e.preventDefault(); runCmd(); }}>
        <span className="quick-cli-prompt">$ agenthub</span>
        <input
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          placeholder='review "def add(a,b): return a-b"'
          aria-label="AgentHub command"
        />
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Running…" : "Run"}
        </button>
      </form>
      <div className="quick-cli-presets">
        {[
          'review "What is 12*7?"',
          'sql "Reply with the word OK"',
          'review "What is 12*7?" | sql',
        ].map((p) => (
          <button
            key={p}
            type="button"
            className="preset-chip"
            onClick={() => { setCmd(p); runCmd(p); }}
          >
            {p}
          </button>
        ))}
      </div>
      {out && <div className="quick-cli-out">{out}</div>}
    </div>
  );
}

function AgentDetail({ slug, suites, onBack, onFork, onGlobalChange }) {
  const [data, setData] = useState(null);
  const [comments, setComments] = useState([]);
  const [cAuthor, setCAuthor] = useState("");
  const [cBody, setCBody] = useState("");
  const [tab, setTab] = useState("card");
  const [suite, setSuite] = useState("basics-v1");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [input, setInput] = useState("");
  const [runOut, setRunOut] = useState(null);
  const [depInput, setDepInput] = useState("");
  const [depOut, setDepOut] = useState("");

  const load = useCallback(() => {
    api(`/agents/${slug}`).then(setData).catch((e) => setErr(e.message));
    api(`/agents/${slug}/comments`).then(setComments).catch(() => {});
  }, [slug]);

  useEffect(() => { load(); }, [load]);

  const act = async (name, fn) => {
    setBusy(name);
    setErr("");
    try {
      await fn();
      await load();
      onGlobalChange();
    } catch (e) {
      setErr(e.message);
    }
    setBusy("");
  };

  if (!data) {
    return (
      <div className="panel-box">
        <button className="btn btn-sm" onClick={onBack}>← Back to Agents</button>
        <p className="muted" style={{ marginTop: 12 }}>{err || "Loading agent card…"}</p>
      </div>
    );
  }

  const { agent: a, benchmarks, deployments } = data;
  const dep = deployments[0];
  const cliCmd = `agenthub run ${a.command} "your prompt"`;
  const curlCmd = dep
    ? `curl -X POST ${window.location.origin}/api/run/${dep.endpoint} \\\n  -H "Content-Type: application/json" \\\n  -d '{"input": "hello"}'`
    : "";

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(a, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${a.slug}.agent.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="detail-header">
        <button className="btn btn-sm" onClick={onBack}>← Back to Agents</button>
        <div className="detail-top">
          <div>
            <div className="repo-path" style={{ fontSize: "0.95rem", marginBottom: 4 }}>
              <span>{a.author}</span> / <strong>{a.command}</strong>{" "}
              <span className="version-badge">v{a.version}</span>
            </div>
            <h2 style={{ margin: "0 0 6px", fontSize: "1.6rem" }}>{a.name}</h2>
            <div className="tag-row">
              <span className="tag-chip mono">{a.model}</span>
              {a.tags.map((t) => <span key={t} className="tag-chip">{t}</span>)}
              <span className={`score-pill ${scoreClass(a.best_score)}`}>Best Score: {pct(a.best_score)}</span>
              {dep && <span className="live-dot">Live Endpoint</span>}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn" disabled={busy === "star"} onClick={() => act("star", () => api(`/agents/${a.slug}/star`, { method: "POST" }))}>
              ★ Star ({a.stars})
            </button>
            <button className="btn" onClick={() => onFork(a)}>⑂ Fork & Remix</button>
            <CopyBtn text={cliCmd} label="Copy CLI Command" className="btn" />
            <button className="btn" onClick={exportJson}>Export JSON</button>
          </div>
        </div>

        {err && <div className="error-banner">{err}</div>}

        <div className="detail-tabs">
          {[
            ["card", "Model Card"],
            ["run", "Run & Terminal"],
            ["bench", `Benchmarks (${benchmarks.length})`],
            ["deploy", `Deploy & API (${deployments.length})`],
            ["community", `Community (${comments.length})`],
          ].map(([id, label]) => (
            <button key={id} className={`detail-tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="detail-body">
        <div className="panel-box">
          {tab === "card" && (
            <>
              <h3>About this agent</h3>
              <p>{a.description}</p>
              {a.repo_url && (
                <p>Source repository: <a href={a.repo_url} target="_blank" rel="noreferrer">{a.repo_url}</a></p>
              )}
              <h3 style={{ marginTop: 20 }}>Quickstart via CLI</h3>
              <div className="code-block">
                {`# Run by command\nagenthub run ${a.command} "your input"\n\n# Shortcut\nagenthub ${a.command} "your input"\n\n# Pipe from stdin\necho "your input" | agenthub run ${a.command}`}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 20 }}>
                <h3 style={{ margin: 0 }}>System Prompt</h3>
                <CopyBtn text={a.system_prompt} label="Copy Prompt" />
              </div>
              <div className="prompt-box">{a.system_prompt}</div>
            </>
          )}

          {tab === "run" && (
            <>
              <h3>Run <span className="mono">{a.command}</span> interactively</h3>
              <p className="muted" style={{ marginTop: 0, fontSize: "0.85rem" }}>
                Executes <code>POST /api/agents/{a.slug}/run</code> directly from the browser.
              </p>
              <div className="field">
                <textarea rows={4} value={input} onChange={(e) => setInput(e.target.value)} placeholder={`Ask ${a.name} something (e.g. "What is 12*7?")`} />
              </div>
              <button
                className="btn btn-primary"
                disabled={!input.trim() || busy === "run"}
                onClick={async () => {
                  setBusy("run");
                  setErr("");
                  const t0 = performance.now();
                  try {
                    const res = await api(`/agents/${a.slug}/run`, { method: "POST", body: JSON.stringify({ input }) });
                    setRunOut({ ...res, ms: Math.round(performance.now() - t0) });
                  } catch (e) { setErr(e.message); }
                  setBusy("");
                }}
              >
                {busy === "run" ? "Running…" : `Run ${a.command}`}
              </button>
              {runOut && (
                <div style={{ marginTop: 14 }}>
                  <div className="muted" style={{ fontSize: "0.78rem", marginBottom: 4 }}>
                    Runner: <strong>{runOut.runner}</strong> · {runOut.ms}ms
                  </div>
                  <div className="code-block">{runOut.output}</div>
                </div>
              )}
            </>
          )}

          {tab === "bench" && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <h3 style={{ margin: 0 }}>Benchmark Suites</h3>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select value={suite} onChange={(e) => setSuite(e.target.value)} style={{ padding: "6px 10px", borderRadius: 7, border: "1px solid var(--line)", background: "var(--bg-subtle)", color: "var(--ink)" }}>
                    {Object.entries(suites).map(([k, count]) => <option key={k} value={k}>{k} ({count} tests)</option>)}
                  </select>
                  <button className="btn btn-primary" disabled={busy === "bench"} onClick={() => act("bench", () => api(`/agents/${a.slug}/benchmark?suite=${encodeURIComponent(suite)}`, { method: "POST" }))}>
                    {busy === "bench" ? "Running…" : "Run Benchmark"}
                  </button>
                </div>
              </div>
              {benchmarks.length === 0 ? (
                <p className="muted" style={{ marginTop: 14 }}>No benchmark runs yet.</p>
              ) : (
                <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10 }}>
                  {benchmarks.map((b) => (
                    <details key={b.id} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "10px 14px", background: "var(--bg-subtle)" }}>
                      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                        <span className="mono">{b.suite}</span> — {b.passed}/{b.total} ({pct(b.score)}){" "}
                        <span className="muted" style={{ fontWeight: 400 }}>· {b.runner} runner</span>
                      </summary>
                      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                        {b.details.map((d, i) => (
                          <div key={i} style={{ padding: 8, borderRadius: 6, background: "var(--card)", borderLeft: `3px solid ${d.passed ? "var(--good)" : "var(--bad)"}` }}>
                            <div style={{ fontSize: "0.82rem", fontWeight: 600 }}>{d.passed ? "PASS" : "FAIL"}: {d.prompt}</div>
                            <div className="muted mono" style={{ fontSize: "0.78rem", marginTop: 2 }}>Output: {d.output}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === "deploy" && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <h3 style={{ margin: 0 }}>Hosted Inference Endpoint</h3>
                <button className="btn btn-primary" disabled={busy === "dep"} onClick={() => act("dep", () => api(`/agents/${a.slug}/deploy`, { method: "POST" }))}>
                  {busy === "dep" ? "Deploying…" : dep ? "Create New Endpoint" : "Deploy Endpoint"}
                </button>
              </div>
              {!dep ? (
                <p className="muted" style={{ marginTop: 12 }}>Deploy this agent to mint a live REST endpoint at <code>POST /api/run/&lt;endpoint&gt;</code>.</p>
              ) : (
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="live-dot">Active: <code className="mono">/api/run/{dep.endpoint}</code></span>
                    <CopyBtn text={curlCmd} label="Copy cURL" />
                  </div>
                  <div className="code-block">{curlCmd}</div>
                  <div className="field" style={{ marginTop: 14 }}>
                    <label>Test live endpoint</label>
                    <textarea rows={3} value={depInput} onChange={(e) => setDepInput(e.target.value)} placeholder="Send JSON input to the deployed endpoint" />
                  </div>
                  <button className="btn btn-dark" disabled={!depInput.trim()} onClick={async () => {
                    try {
                      const r = await api(`/run/${dep.endpoint}`, { method: "POST", body: JSON.stringify({ input: depInput }) });
                      setDepOut(r.output);
                    } catch (e) { setErr(e.message); }
                  }}>
                    Send Request
                  </button>
                  {depOut && <div className="code-block" style={{ marginTop: 10 }}>{depOut}</div>}
                </div>
              )}
            </>
          )}

          {tab === "community" && (
            <>
              <h3>Community Discussions</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!cAuthor.trim() || !cBody.trim()) return;
                  await act("comment", async () => {
                    await api(`/agents/${a.slug}/comments`, { method: "POST", body: JSON.stringify({ author: cAuthor, body: cBody }) });
                    setCBody("");
                  });
                }}
                style={{ marginBottom: 16 }}
              >
                <div className="field"><input required placeholder="Your handle (e.g. dev-alex)" value={cAuthor} onChange={(e) => setCAuthor(e.target.value)} /></div>
                <div className="field"><textarea required rows={2} placeholder="Share prompt tips, benchmark feedback, or use cases..." value={cBody} onChange={(e) => setCBody(e.target.value)} /></div>
                <button className="btn btn-primary btn-sm" disabled={busy === "comment"}>{busy === "comment" ? "Posting…" : "Post Comment"}</button>
              </form>
              {comments.length === 0 ? (
                <p className="muted">No comments yet. Start the discussion!</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {comments.map((c) => (
                    <div key={c.id} className="comment-item">
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem" }}>
                        <strong>@{c.author}</strong>
                        <span className="muted">{new Date(c.created_at * 1000).toLocaleString()}</span>
                      </div>
                      <p style={{ margin: "6px 0 0", fontSize: "0.88rem" }}>{c.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <aside className="panel-box" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <h4 style={{ margin: "0 0 6px", fontSize: "0.75rem", textTransform: "uppercase", color: "var(--muted)" }}>Agent Metadata</h4>
            <div style={{ fontSize: "0.85rem", display: "grid", gap: 6 }}>
              <div><span className="muted">Command:</span> <code className="mono">{a.command}</code></div>
              <div><span className="muted">Slug:</span> <code className="mono">{a.slug}</code></div>
              <div><span className="muted">Model:</span> <span className="mono">{a.model}</span></div>
              <div><span className="muted">Author:</span> {a.author}</div>
              <div><span className="muted">Version:</span> {a.version}</div>
            </div>
          </div>
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
            <h4 style={{ margin: "0 0 6px", fontSize: "0.75rem", textTransform: "uppercase", color: "var(--muted)" }}>Install CLI</h4>
            <div className="code-block" style={{ fontSize: "0.74rem" }}>pip install ./cli</div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function PublishModal({ initial = null, onClose, onDone }) {
  const [f, setF] = useState({
    name: initial ? `${initial.name} Fork` : "",
    command: initial ? `${initial.command}-v2` : "",
    author: "",
    description: initial ? initial.description : "",
    system_prompt: initial ? initial.system_prompt : "",
    tags: initial ? (initial.tags || []).join(", ") : "",
    model: initial ? initial.model : "claude-sonnet-4-6",
    repo_url: initial ? initial.repo_url || "" : "",
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const previewCmd = (f.command || f.name || "my-agent").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const created = await api("/agents", {
        method: "POST",
        body: JSON.stringify({ ...f, tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean) }),
      });
      onDone(created);
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: "1.25rem" }}>Publish Open-Source Agent</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>✕</button>
        </div>
        <div className="field"><label>Agent Name *</label><input required placeholder="e.g. Commit Message Writer" value={f.name} onChange={set("name")} /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div className="field"><label>CLI Command</label><input placeholder="e.g. commit" value={f.command} onChange={set("command")} /></div>
          <div className="field"><label>Author / Org *</label><input required placeholder="e.g. your-handle" value={f.author} onChange={set("author")} /></div>
        </div>
        <div className="muted mono" style={{ fontSize: "0.76rem", marginBottom: 10 }}>
          CLI preview: <strong>agenthub run {previewCmd || "agent"} "..."</strong>
        </div>
        <div className="field"><label>Description *</label><textarea required rows={2} placeholder="What does this agent do?" value={f.description} onChange={set("description")} /></div>
        <div className="field"><label>System Prompt *</label><textarea required rows={4} placeholder="You are an expert..." value={f.system_prompt} onChange={set("system_prompt")} /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div className="field"><label>Tags (comma separated)</label><input placeholder="code, git, productivity" value={f.tags} onChange={set("tags")} /></div>
          <div className="field"><label>Model</label><input value={f.model} onChange={set("model")} /></div>
        </div>
        <div className="field"><label>Repository URL (optional)</label><input placeholder="https://github.com/..." value={f.repo_url} onChange={set("repo_url")} /></div>
        {err && <div className="error-banner">{err}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Publishing…" : "Publish Agent"}</button>
        </div>
      </form>
    </div>
  );
}

function ArenaView({ agents, onStarred }) {
  const [slugA, setSlugA] = useState(agents[0]?.slug || "");
  const [slugB, setSlugB] = useState(agents[1]?.slug || agents[0]?.slug || "");
  const [prompt, setPrompt] = useState("What is 12*7? Answer with the number only.");
  const [resA, setResA] = useState(null);
  const [resB, setResB] = useState(null);
  const [winner, setWinner] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!slugA && agents[0]) setSlugA(agents[0].slug);
    if (!slugB && (agents[1] || agents[0])) setSlugB((agents[1] || agents[0]).slug);
  }, [agents, slugA, slugB]);

  const runBattle = async (e) => {
    e.preventDefault();
    if (!slugA || !slugB || !prompt.trim()) return;
    setBusy(true);
    setWinner("");
    const runOne = async (slug) => {
      const t0 = performance.now();
      const r = await api(`/agents/${slug}/run`, { method: "POST", body: JSON.stringify({ input: prompt }) });
      return { ...r, ms: Math.round(performance.now() - t0) };
    };
    const [a, b] = await Promise.all([runOne(slugA), runOne(slugB)]);
    setResA(a);
    setResB(b);
    setBusy(false);
  };

  const vote = async (side, slug) => {
    setWinner(side);
    await api(`/agents/${slug}/star`, { method: "POST" });
    onStarred();
  };

  return (
    <div>
      <div className="hub-toolbar">
        <div>
          <h2 style={{ margin: 0 }}>Agent Arena — Side-by-Side Battle</h2>
          <span className="muted" style={{ fontSize: "0.85rem" }}>Compare any two open-source agents on the same prompt and vote for the best output.</span>
        </div>
      </div>
      <form className="panel-box" onSubmit={runBattle}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
          <div className="field" style={{ margin: 0 }}>
            <label>Agent A</label>
            <select value={slugA} onChange={(e) => setSlugA(e.target.value)}>
              {agents.map((a) => <option key={a.slug} value={a.slug}>{a.name} ({a.command})</option>)}
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label>Agent B</label>
            <select value={slugB} onChange={(e) => setSlugB(e.target.value)}>
              {agents.map((a) => <option key={a.slug} value={a.slug}>{a.name} ({a.command})</option>)}
            </select>
          </div>
        </div>
        <div className="field"><label>Shared Prompt</label><textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
        <button className="btn btn-primary" disabled={busy || !agents.length}>{busy ? "Running Both Agents…" : "⚔ Run Battle"}</button>
      </form>
      {(resA || resB) && (
        <div className="arena-grid">
          {[["A", slugA, resA], ["B", slugB, resB]].map(([side, slug, res]) => (
            <div key={side} className={`arena-card ${winner === side ? "winner" : ""}`}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>Agent {side}: <code className="mono">{slug}</code></strong>
                {res && <span className="muted mono" style={{ fontSize: "0.78rem" }}>{res.runner} · {res.ms}ms</span>}
              </div>
              <div className="code-block" style={{ flex: 1 }}>{res?.output || "…"}</div>
              <button type="button" className={`btn btn-sm ${winner === side ? "btn-primary" : ""}`} onClick={() => vote(side, slug)}>
                {winner === side ? "★ Voted Winner (+1 Star)" : "★ Vote Winner"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LeaderboardView({ agents, onSelect }) {
  const ranked = [...agents].sort((a, b) => (b.best_score ?? -1) - (a.best_score ?? -1) || b.stars - a.stars);
  return (
    <div>
      <div className="hub-toolbar">
        <h2>Open-Source Agent Leaderboard</h2>
        <span className="muted" style={{ fontSize: "0.85rem" }}>Ranked by best benchmark score & stars</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Agent</th><th>Command</th><th>Model</th><th>Best Score</th><th>Stars</th></tr></thead>
          <tbody>
            {ranked.map((a, idx) => (
              <tr key={a.id} onClick={() => onSelect(a.slug)}>
                <td className="mono">{idx + 1}</td>
                <td><strong>{a.name}</strong><div className="muted" style={{ fontSize: "0.78rem" }}>{a.author}</div></td>
                <td><code className="mono">agenthub {a.command}</code></td>
                <td className="mono" style={{ fontSize: "0.8rem" }}>{a.model}</td>
                <td><span className={`score-pill ${scoreClass(a.best_score)}`}>{pct(a.best_score)}</span></td>
                <td>★ {a.stars}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CliDocsView() {
  const blocks = [
    ["1. Install the CLI", "pip install ./cli\nagenthub --help"],
    ["2. Search & Inspect", "agenthub search sql\nagenthub info review"],
    ["3. Run Any Agent by Command", 'agenthub run review "def add(a,b): return a-b"\nagenthub review "def add(a,b): return a-b"\necho "SELECT * FROM users" | agenthub run sql'],
    ["4. Benchmark & Deploy", "agenthub benchmark review\nagenthub deploy review"],
    ["5. Publish Your Own Agent", 'agenthub publish \\\n  --name "My Agent" \\\n  --command mine \\\n  --author me \\\n  --description "Helpful assistant" \\\n  --prompt-file prompt.txt \\\n  --tags "code,tools"'],
  ];
  return (
    <div>
      <div className="hub-toolbar">
        <h2>AgentHub CLI & Command Reference</h2>
        <span className="muted" style={{ fontSize: "0.85rem" }}>Access every agent from your terminal</span>
      </div>
      <div className="docs-grid">
        {blocks.map(([title, code]) => (
          <div key={title} className="panel-box">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>{title}</h3>
              <CopyBtn text={code} />
            </div>
            <div className="code-block" style={{ marginTop: 10 }}>{code}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [agents, setAgents] = useState([]);
  const [stats, setStats] = useState({ agents: 0, benchmarks: 0, deployments: 0, stars: 0, deployed_agent_ids: [] });
  const [suites, setSuites] = useState({ "basics-v1": 5 });
  const [view, setView] = useState("hub");
  const [sel, setSel] = useState(null);
  const [pub, setPub] = useState(false);
  const [forkData, setForkData] = useState(null);

  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [benchFilter, setBenchFilter] = useState("all");
  const [sort, setSort] = useState("stars");

  const [theme, setTheme] = useState(() => localStorage.getItem("agenthub-theme") || "light");
  const searchRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("agenthub-theme", theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refresh = useCallback(() => {
    const p = new URLSearchParams({ q, tag, sort });
    api("/agents?" + p).then(setAgents).catch(() => setAgents([]));
    api("/stats").then(setStats).catch(() => {});
    api("/suites").then(setSuites).catch(() => {});
  }, [q, tag, sort]);

  useEffect(() => { refresh(); }, [refresh]);

  const tagCounts = agents.reduce((acc, a) => {
    a.tags.forEach((t) => { acc[t] = (acc[t] || 0) + 1; });
    return acc;
  }, {});
  const deployedIds = new Set(stats.deployed_agent_ids || []);

  const filtered = agents.filter((a) => {
    if (benchFilter === "rated" && a.best_score == null) return false;
    if (benchFilter === "top" && (a.best_score ?? 0) < 0.8) return false;
    return true;
  });

  const starInline = async (e, slug) => {
    e.stopPropagation();
    await api(`/agents/${slug}/star`, { method: "POST" });
    refresh();
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button className="brand" onClick={() => { setView("hub"); setSel(null); }}>
            <span className="brand-badge">AH</span>
            <span>AgentHub</span>
            <span className="oss-pill">Open Source</span>
          </button>

          <div className="search-wrap">
            <span className="search-icon">⌕</span>
            <input
              ref={searchRef}
              placeholder="Search agents, commands, authors..."
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (sel) setSel(null);
                if (view !== "hub") setView("hub");
              }}
            />
            <span className="kbd">/</span>
          </div>

          <nav className="nav-tabs">
            {[["hub", "Agents"], ["arena", "Arena"], ["leaderboard", "Leaderboard"], ["docs", "CLI & Docs"]].map(([id, label]) => (
              <button key={id} className={`nav-tab ${view === id && !sel ? "active" : ""}`} onClick={() => { setView(id); setSel(null); }}>
                {label}
              </button>
            ))}
          </nav>

          <button className="btn btn-icon" title="Toggle theme" onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}>
            {theme === "dark" ? "☀" : "☾"}
          </button>
          <button className="btn btn-primary" onClick={() => setPub(true)}>+ New Agent</button>
        </div>
      </header>

      <div className="container">
        {sel ? (
          <AgentDetail
            slug={sel}
            suites={suites}
            onBack={() => setSel(null)}
            onFork={(a) => { setForkData(a); setPub(true); }}
            onGlobalChange={refresh}
          />
        ) : view === "arena" ? (
          <ArenaView agents={agents} onStarred={refresh} />
        ) : view === "leaderboard" ? (
          <LeaderboardView agents={agents} onSelect={(s) => setSel(s)} />
        ) : view === "docs" ? (
          <CliDocsView />
        ) : (
          <>
            <section className="hero">
              <div>
                <h1>The Open-Source Hub for AI Agents</h1>
                <p>
                  Discover community-built agents, benchmark them on standard suites, deploy live APIs, and run any agent from your terminal with <code>agenthub run &lt;command&gt;</code>.
                </p>
                <div className="stats-row">
                  <div className="stat-pill">{stats.agents} <span>Agents</span></div>
                  <div className="stat-pill">{stats.benchmarks} <span>Benchmark Runs</span></div>
                  <div className="stat-pill">{stats.deployments} <span>Live Endpoints</span></div>
                  <div className="stat-pill">★ {stats.stars} <span>Total Stars</span></div>
                </div>
              </div>
              <QuickTerminal />
            </section>

            <div className="hub-layout">
              <aside className="sidebar">
                <div className="filter-group">
                  <h4>Tasks & Tags</h4>
                  <div className="filter-list">
                    <button className={`filter-item ${!tag ? "active" : ""}`} onClick={() => setTag("")}>
                      <span>All Tasks</span><span className="filter-count">{agents.length}</span>
                    </button>
                    {Object.entries(tagCounts).map(([t, count]) => (
                      <button key={t} className={`filter-item ${tag === t ? "active" : ""}`} onClick={() => setTag(tag === t ? "" : t)}>
                        <span>{t}</span><span className="filter-count">{count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="filter-group">
                  <h4>Benchmark Status</h4>
                  <div className="filter-list">
                    {[["all", "All Agents"], ["rated", "Benchmarked"], ["top", "Top Scored (≥80%)"]].map(([k, label]) => (
                      <button key={k} className={`filter-item ${benchFilter === k ? "active" : ""}`} onClick={() => setBenchFilter(k)}>
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </aside>

              <section>
                {agents.length > 0 && !q && !tag && benchFilter === "all" && (
                  <div style={{ marginBottom: 22 }}>
                    <div className="hub-toolbar" style={{ marginBottom: 10 }}>
                      <h2>Top Agents</h2>
                      <button className="btn btn-sm" onClick={() => setView("leaderboard")}>Full Leaderboard →</button>
                    </div>
                    <div className="agent-grid">
                      {[...agents]
                        .sort((a, b) => (b.best_score ?? -1) - (a.best_score ?? -1) || b.stars - a.stars)
                        .slice(0, 3)
                        .map((a, i) => (
                          <article key={`top-${a.id}`} className="agent-card" onClick={() => setSel(a.slug)}>
                            <div className="card-top">
                              <div className="card-repo">
                                <span className="brand-badge" style={{ width: 24, height: 24, fontSize: "0.75rem" }}>#{i + 1}</span>
                                <span className="repo-path">{a.author} / <strong>{a.command}</strong></span>
                              </div>
                              <span className={`score-pill ${scoreClass(a.best_score)}`}>{pct(a.best_score)}</span>
                            </div>
                            <h3 className="card-title">{a.name}</h3>
                            <div className="cmd-pill" onClick={(e) => e.stopPropagation()}>
                              <span>$ agenthub run {a.command}</span>
                              <CopyBtn text={`agenthub run ${a.command} "hello"`} label="Copy" />
                            </div>
                            <div className="card-foot">
                              <span>★ {a.stars}</span>
                              {a.repo_url && (
                                <a href={a.repo_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Repo ↗</a>
                              )}
                            </div>
                          </article>
                        ))}
                    </div>
                  </div>
                )}

                <div className="hub-toolbar">
                  <h2>Agents <span className="muted" style={{ fontWeight: 500 }}>({filtered.length})</span></h2>
                  <select value={sort} onChange={(e) => setSort(e.target.value)}>
                    <option value="stars">Sort: Most Starred</option>
                    <option value="score">Sort: Best Benchmark</option>
                    <option value="new">Sort: Newest</option>
                  </select>
                </div>

                {filtered.length === 0 ? (
                  <div className="panel-box"><p className="muted" style={{ margin: 0 }}>No agents match your filters.</p></div>
                ) : (
                  <div className="agent-grid">
                    {filtered.map((a) => (
                      <article key={a.id} className="agent-card" onClick={() => setSel(a.slug)}>
                        <div className="card-top">
                          <div className="card-repo">
                            <span className="avatar">{initials(a.author)}</span>
                            <span className="repo-path">{a.author} / <strong>{a.command}</strong></span>
                          </div>
                          <span className="version-badge">v{a.version}</span>
                        </div>
                        <h3 className="card-title">{a.name}</h3>
                        <p className="card-desc">{a.description}</p>
                        <div className="cmd-pill" onClick={(e) => e.stopPropagation()}>
                          <span>$ agenthub run {a.command}</span>
                          <CopyBtn text={`agenthub run ${a.command} "hello"`} label="Copy" />
                        </div>
                        <div className="tag-row">{a.tags.map((t) => <span key={t} className="tag-chip">{t}</span>)}</div>
                        <div className="card-foot">
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span className={`score-pill ${scoreClass(a.best_score)}`}>{pct(a.best_score)}</span>
                            {deployedIds.has(a.id) && <span className="live-dot">Live</span>}
                            {a.repo_url && (
                              <a href={a.repo_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Repo ↗</a>
                            )}
                          </div>
                          <button className="btn btn-sm" onClick={(e) => starInline(e, a.slug)} title="Star this agent">★ {a.stars}</button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>

      {pub && (
        <PublishModal
          initial={forkData}
          onClose={() => { setPub(false); setForkData(null); }}
          onDone={(created) => {
            setPub(false);
            setForkData(null);
            refresh();
            if (created?.slug) setSel(created.slug);
          }}
        />
      )}
    </>
  );
}
