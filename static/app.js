(() => {
  "use strict";

  const HISTORY_KEY = "research_alwayzz_history_v1";
  const STEPS = ["search", "reader", "writer", "critic"];

  let running = false;
  let controller = null;
  let current = null;
  let history = [];

  const $ = (id) => document.getElementById(id);

  // ============================================================
  // Helpers
  // ============================================================

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
    } catch {
      return null;
    }
  }

  function getDomain(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  function inlineMd(raw) {
    let s = esc(raw);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
      const clean = safeUrl(url);
      return clean
        ? `<a href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    s = s.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (m, prefix, url) => {
      const trimmed = url.replace(/[.,;:!?)]+$/, "");
      const trail = url.slice(trimmed.length);
      const clean = safeUrl(trimmed);
      return clean
        ? `${prefix}<a href="${esc(clean)}" target="_blank" rel="noopener noreferrer">${esc(trimmed)}</a>${trail}`
        : m;
    });
    return s;
  }

  function renderMd(md) {
    if (!md || !md.trim()) return `<p class="panel-empty">Waiting for output…</p>`;
    const lines = String(md).replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      if (line.trim().startsWith("```")) {
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          buf.push(esc(lines[i]));
          i++;
        }
        i++;
        out.push(`<pre><code>${buf.join("\n")}</code></pre>`);
        continue;
      }

      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        out.push("<hr />");
        i++;
        continue;
      }

      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        const lvl = h[1].length;
        out.push(`<h${lvl}>${inlineMd(h[2].trim())}</h${lvl}>`);
        i++;
        continue;
      }

      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const row = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        const head = row(line);
        i += 2;
        const body = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          body.push(row(lines[i]));
          i++;
        }
        out.push(
          `<table><thead><tr>${head.map((c) => `<th>${inlineMd(c)}</th>`).join("")}</tr></thead>` +
          `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        );
        continue;
      }

      if (line.trim().startsWith(">")) {
        const buf = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          buf.push(inlineMd(lines[i].replace(/^\s*>\s?/, "")));
          i++;
        }
        out.push(`<blockquote>${buf.join("<br />")}</blockquote>`);
        continue;
      }

      if (/^\s*[-*•]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(`<li>${inlineMd(lines[i].replace(/^\s*[-*•]\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(`<li>${inlineMd(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      const p = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith("```") &&
        !lines[i].trim().startsWith(">") &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !/^\s*([-*_])\1{2,}\s*$/.test(lines[i])
      ) {
        p.push(inlineMd(lines[i]));
        i++;
      }
      out.push(`<p>${p.join("<br />")}</p>`);
    }

    return out.join("\n");
  }

  // ============================================================
  // Decorative Curved Lines & Seamless Marquee
  // ============================================================

  function buildDecorativeLines() {
    const left = $("linesLeft");
    const right = $("linesRight");
    const top = $("linesTop");

    for (let i = 0; i < 20; i++) {
      const l = document.createElement("div");
      l.className = "curve-line";
      l.style.width = `${60 + i * 10}px`;
      l.style.animationDelay = `${i * 0.25}s`;
      left.appendChild(l);

      const r = document.createElement("div");
      r.className = "curve-line";
      r.style.width = `${60 + i * 10}px`;
      r.style.animationDelay = `${i * 0.25}s`;
      right.appendChild(r);

      const t = document.createElement("div");
      t.className = "curve-line-top";
      t.style.height = `${48 + i * 10}px`;
      t.style.animationDelay = `${i * 0.25}s`;
      top.appendChild(t);
    }

    // Duplicate ticker items 4x for seamless marquee loop
    const track = $("tickerTrack");
    const base = track.innerHTML;
    track.innerHTML = base + base + base + base;
  }

  // ============================================================
  // Drawer Navigation
  // ============================================================

  function setDrawer(open) {
    const drawer = $("drawer");
    const btn = $("menuBtn");
    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    btn.setAttribute("aria-expanded", String(open));
    $("menuBtnLabel").textContent = open ? "Close" : "Menu";
    document.body.style.overflow = open ? "hidden" : "";
  }

  function initDrawer() {
    $("menuBtn").addEventListener("click", () => {
      const isOpen = $("drawer").classList.contains("open");
      setDrawer(!isOpen);
    });

    document.querySelectorAll(".drawer-link").forEach((link) => {
      link.addEventListener("click", (e) => {
        const action = link.dataset.drawerAction;
        setDrawer(false);
        if (action === "research") {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: "smooth" });
          setTimeout(() => $("topicInput").focus(), 350);
        } else if (action === "recent") {
          if ($("recent").classList.contains("hidden")) {
            e.preventDefault();
          }
        } else if (["report", "critic", "search"].includes(action)) {
          if ($("results").classList.contains("hidden")) {
            e.preventDefault();
          } else {
            switchTab(action);
          }
        }
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("drawer").classList.contains("open")) {
        setDrawer(false);
      }
    });
  }

  // ============================================================
  // Tabs, Stages & Critic
  // ============================================================

  function switchTab(tab) {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tab}`);
    });
  }

  function setStage(step, status, label) {
    const el = document.querySelector(`.stage[data-step="${step}"]`);
    if (!el) return;
    el.classList.remove("running", "done", "error");
    if (status) el.classList.add(status);
    $(`state-${step}`).textContent = label;
  }

  function cleanReportHeader(md) {
    if (!md) return md;
    const lines = String(md).replace(/\r\n/g, "\n").split("\n");
    return lines
      .filter((line, idx) => {
        if (idx > 8) return true;
        return !/^\s*(?:\*{1,2}|_{1,2})?(?:date|time|day|generated|updated|timestamp)(?:\*{1,2}|_{1,2})?\s*:\s*.+$/i.test(line);
      })
      .join("\n");
  }

  function resetResultsUI() {
    STEPS.forEach((s) => setStage(s, "", "Idle"));
    $("runStatusLine").textContent = "";
    $("runStatusLine").classList.add("hidden");
    $("errorBox").classList.add("hidden");
    $("errorBox").textContent = "";
    $("reportContent").innerHTML = `<p class="panel-empty">Waiting for Writer Chain…</p>`;
    $("criticContent").innerHTML = `<p class="panel-empty">Waiting for Critic Chain…</p>`;
    $("searchContent").innerHTML = `<p class="panel-empty">Waiting for Search Agent…</p>`;
    $("scrapedContent").innerHTML = `<p class="panel-empty">Waiting for Reader Agent…</p>`;
    $("searchSources").classList.add("hidden");
    $("searchSources").innerHTML = "";
    $("copyBtn").disabled = true;
    $("downloadBtn").disabled = true;
    $("printBtn").disabled = true;
  }

  function renderSources(urls) {
    const box = $("searchSources");
    const clean = (urls || []).map(safeUrl).filter(Boolean).slice(0, 10);
    if (!clean.length) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    box.innerHTML = clean
      .map((u) => `<a class="source-pill" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(getDomain(u))} ↗</a>`)
      .join("");
  }

  function renderCritic(critic) {
    if (!critic || (!critic.raw && critic.score == null)) {
      $("criticContent").innerHTML = `<p class="panel-empty">Waiting for Critic Chain…</p>`;
      return;
    }
    const max = critic.score_max || 10;
    const strengths = critic.strengths || [];
    const improvements = critic.improvements || [];

    $("criticContent").innerHTML = `
      <div class="critic-top">
        <div class="critic-score-big">${critic.score != null ? esc(critic.score) : "—"}<span>/${esc(max)}</span></div>
        <div class="critic-verdict-wrap">
          <span class="critic-label">One-line verdict</span>
          <p class="critic-verdict">${esc(critic.verdict || "Evaluation complete.")}</p>
        </div>
      </div>
      <div class="critic-cols">
        <div class="critic-col">
          <h3>Strengths</h3>
          <ul>${strengths.length ? strengths.map((s) => `<li>${esc(s)}</li>`).join("") : "<li>None listed.</li>"}</ul>
        </div>
        <div class="critic-col">
          <h3>Areas to Improve</h3>
          <ul>${improvements.length ? improvements.map((s) => `<li>${esc(s)}</li>`).join("") : "<li>None listed.</li>"}</ul>
        </div>
      </div>
      <details class="raw-toggle">
        <summary>View raw critic output</summary>
        <pre>${esc(critic.raw || "")}</pre>
      </details>
    `;
  }

  // ============================================================
  // Backend Info
  // ============================================================

  async function loadInfo() {
    try {
      const r = await fetch("/api/info");
      if (!r.ok) throw new Error();
      const d = await r.json();
      const model = d.model?.model || "unknown";
      const provider = d.model?.provider || "groq";

      $("statusModel").textContent = `${model}`;
      $("drawerModelText").textContent = `${model} · ${provider}`;

      const missing = [];
      if (!d.env?.groq_api_key_set) missing.push("GROQ_API_KEY");
      if (!d.env?.tavily_api_key_set) missing.push("TAVILY_API_KEY");

      if (missing.length || d.model?.error) {
        $("statusDot").className = "status-dot error";
        $("statusSub").textContent = missing.length ? `Missing ${missing.join(", ")}` : "Model load error";
        $("envWarning").textContent = missing.length
          ? `Add ${missing.join(" and ")} to .env to run the pipeline.`
          : d.model.error;
        $("envWarning").classList.remove("hidden");
      } else {
        $("statusDot").className = "status-dot";
        $("statusSub").textContent = `${provider} · ready`;
        $("envWarning").classList.add("hidden");
      }
    } catch {
      $("statusDot").className = "status-dot error";
      $("statusModel").textContent = "Backend offline";
      $("statusSub").textContent = "Start FastAPI server";
    }
  }

  // ============================================================
  // History (localStorage)
  // ============================================================

  function loadHistory() {
    try {
      history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    } catch {
      history = [];
    }
    renderHistory();
  }

  function saveHistory(session) {
    history = [session, ...history.filter((h) => h.id !== session.id)].slice(0, 12);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // ignore
    }
    renderHistory();
  }

  function renderHistory() {
    const sec = $("recent");
    const list = $("historyList");
    if (!history.length) {
      sec.classList.add("hidden");
      return;
    }
    sec.classList.remove("hidden");
    list.innerHTML = history
      .map((item) => {
        const meta = [
          item.critic?.score != null ? `${item.critic.score}/${item.critic.score_max || 10}` : "",
          item.elapsed != null ? `${item.elapsed}s` : "",
        ].filter(Boolean).join(" · ");
        return `
          <div class="history-item">
            <button type="button" class="history-link" data-id="${esc(item.id)}">${esc(item.topic)}</button>
            <span class="history-meta">${esc(meta)}</span>
          </div>`;
      })
      .join("");

    list.querySelectorAll(".history-link").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = history.find((h) => h.id === btn.dataset.id);
        if (!found) return;
        loadSession(found);
      });
    });
  }

  function loadSession(found) {
    current = found;
    resetResultsUI();
    $("topicInput").value = found.topic;
    $("resultTopic").textContent = found.topic;
    $("runStatusLine").textContent = "";
    $("runStatusLine").classList.add("hidden");
    $("results").classList.remove("hidden");
    $("jumpResultsBtn").classList.remove("hidden");

    if (found.state?.search_results) {
      $("searchContent").innerHTML = renderMd(found.state.search_results);
      setStage("search", "done", found.durations?.search ? `${found.durations.search}s` : "Done");
    }
    if (found.sources?.length) renderSources(found.sources);
    if (found.state?.scraped_content) {
      $("scrapedContent").innerHTML = renderMd(found.state.scraped_content);
      setStage("reader", "done", found.durations?.reader ? `${found.durations.reader}s` : "Done");
    }
    if (found.state?.report) {
      $("reportContent").innerHTML = renderMd(cleanReportHeader(found.state.report));
      setStage("writer", "done", found.durations?.writer ? `${found.durations.writer}s` : "Done");
      $("copyBtn").disabled = false;
      $("downloadBtn").disabled = false;
      $("printBtn").disabled = false;
    }
    if (found.critic || found.state?.feedback) {
      renderCritic(found.critic || { raw: found.state.feedback });
      setStage("critic", "done", found.durations?.critic ? `${found.durations.critic}s` : "Done");
    }
    switchTab("report");
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ============================================================
  // Pipeline Run (SSE stream matching pipeline.py)
  // ============================================================

  async function runResearch(topic) {
    const trimmed = topic.trim();
    if (!trimmed || running) return;

    running = true;
    controller = new AbortController();
    resetResultsUI();

    $("runBtn").classList.add("hidden");
    $("stopBtn").classList.remove("hidden");
    $("topicInput").disabled = true;
    $("results").classList.remove("hidden");
    $("jumpResultsBtn").classList.remove("hidden");
    $("resultTopic").textContent = trimmed;
    $("runStatusLine").textContent = "Starting pipeline…";
    $("runStatusLine").classList.remove("hidden");

    const session = {
      id: `r_${Date.now()}`,
      topic: trimmed,
      state: {},
      durations: {},
      sources: [],
      critic: null,
      elapsed: null,
    };
    current = session;

    $("results").scrollIntoView({ behavior: "smooth", block: "start" });

    try {
      const resp = await fetch("/api/research/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: trimmed }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        let msg = `Request failed (${resp.status})`;
        try {
          const j = await resp.json();
          msg = j.detail || msg;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buf = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split("\n\n");
        buf = chunks.pop() || "";

        for (const chunk of chunks) {
          if (!chunk.trim()) continue;
          let ev = "";
          let dataStr = "";
          for (const line of chunk.split("\n")) {
            if (line.startsWith("event:")) ev = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (ev === "step_start") {
            setStage(payload.step, "running", "Running…");
            $("runStatusLine").textContent = `Step ${payload.step_number} of 4 — ${payload.title}`;
            $("runStatusLine").classList.remove("hidden");
          } else if (ev === "step_complete") {
            session.durations[payload.step] = payload.duration;
            setStage(payload.step, "done", `${payload.duration}s`);

            if (payload.step === "search") {
              session.state.search_results = payload.output;
              session.sources = payload.urls || [];
              $("searchContent").innerHTML = renderMd(payload.output);
              renderSources(payload.urls);
              switchTab("search");
            } else if (payload.step === "reader") {
              session.state.scraped_content = payload.output;
              $("scrapedContent").innerHTML = renderMd(payload.output);
              switchTab("scraped");
            } else if (payload.step === "writer") {
              session.state.report = payload.output;
              $("reportContent").innerHTML = renderMd(cleanReportHeader(payload.output));
              $("copyBtn").disabled = false;
              $("downloadBtn").disabled = false;
              $("printBtn").disabled = false;
              switchTab("report");
            } else if (payload.step === "critic") {
              session.state.feedback = payload.output;
              session.critic = payload.critic;
              renderCritic(payload.critic);
            }
          } else if (ev === "pipeline_error") {
            if (STEPS.includes(payload.step)) setStage(payload.step, "error", "Error");
            $("errorBox").textContent = payload.error || "Pipeline failed.";
            $("errorBox").classList.remove("hidden");
            $("runStatusLine").textContent = `Stopped at ${payload.step}`;
          } else if (ev === "pipeline_complete") {
            session.elapsed = payload.elapsed_seconds;
            session.critic = payload.critic || session.critic;
            session.sources = payload.sources || session.sources;
            session.state = payload.state || session.state;
            renderSources(session.sources);
            $("runStatusLine").textContent = "";
            $("runStatusLine").classList.add("hidden");
            saveHistory(session);
            switchTab("report");
          }
        }
      }
    } catch (err) {
      if (err.name === "AbortError") {
        $("runStatusLine").textContent = "Cancelled";
        STEPS.forEach((s) => {
          const el = document.querySelector(`.stage[data-step="${s}"]`);
          if (el.classList.contains("running")) setStage(s, "", "Idle");
        });
      } else {
        $("errorBox").textContent = String(err.message || err);
        $("errorBox").classList.remove("hidden");
        $("runStatusLine").textContent = "Error";
      }
    } finally {
      running = false;
      $("runBtn").classList.remove("hidden");
      $("stopBtn").classList.add("hidden");
      $("topicInput").disabled = false;
    }
  }

  // ============================================================
  // Bootstrap
  // ============================================================

  document.addEventListener("DOMContentLoaded", () => {
    buildDecorativeLines();
    initDrawer();
    loadHistory();
    loadInfo();

    $("researchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      runResearch($("topicInput").value);
    });

    $("stopBtn").addEventListener("click", () => {
      if (controller) controller.abort();
    });

    $("jumpResultsBtn").addEventListener("click", () => {
      $("results").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll(".stage").forEach((el) => {
      el.addEventListener("click", () => {
        if (!$("results").classList.contains("hidden")) {
          switchTab(el.dataset.tab);
          $("results").scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    $("copyBtn").addEventListener("click", async () => {
      const text = cleanReportHeader(current?.state?.report || "");
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        const orig = $("copyBtn").textContent;
        $("copyBtn").textContent = "Copied";
        setTimeout(() => { $("copyBtn").textContent = orig; }, 1400);
      } catch {
        // ignore
      }
    });

    $("downloadBtn").addEventListener("click", () => {
      const text = cleanReportHeader(current?.state?.report || "");
      if (!text) return;
      const slug = (current.topic || "report")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 50);
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug || "report"}.md`;
      a.click();
      URL.revokeObjectURL(url);
    });

    $("printBtn").addEventListener("click", () => {
      switchTab("report");
      window.print();
    });

    $("clearHistoryBtn").addEventListener("click", () => {
      history = [];
      localStorage.removeItem(HISTORY_KEY);
      renderHistory();
    });
  });
})();
