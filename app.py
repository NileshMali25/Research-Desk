import asyncio
import json
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncGenerator
from urllib.parse import urlparse

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

# Ensure project root .env is loaded (does not modify any existing project files)
BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
load_dotenv(BASE_DIR / ".env")

app = FastAPI(
    title="Multi-Agent Research Studio",
    description="FastAPI backend wrapping the existing agents, tools, and research pipeline.",
    version="1.0.0",
)

# Mount static assets
STATIC_DIR.mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

# Lazy cache for existing project modules so UI loads gracefully even if an API key is missing
_project_modules: dict[str, Any] = {}


def _load_modules() -> dict[str, Any]:
    """Import existing project modules without modifying them."""
    if _project_modules:
        return _project_modules

    import agents  # existing main file
    import pipeline  # existing main file
    import tools  # existing main file

    _project_modules["agents"] = agents
    _project_modules["pipeline"] = pipeline
    _project_modules["tools"] = tools
    return _project_modules


class ResearchRequest(BaseModel):
    topic: str = Field(..., min_length=2, max_length=500, description="Research topic to investigate")


class SearchToolRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=300)


class ScrapeToolRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2000)


def _message_to_text(content: Any) -> str:
    """Safely normalize LangChain message content into plain text."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and "text" in item:
                parts.append(str(item["text"]))
            else:
                parts.append(str(item))
        return "\n".join(parts)
    return str(content)


def _extract_tool_activity(messages: list[Any]) -> list[dict[str, Any]]:
    """Extract real tool calls and outputs from LangChain agent messages."""
    activity: list[dict[str, Any]] = []
    for msg in messages:
        tool_calls = getattr(msg, "tool_calls", None) or []
        for tc in tool_calls:
            if isinstance(tc, dict):
                activity.append(
                    {
                        "type": "call",
                        "name": tc.get("name", "tool"),
                        "args": tc.get("args", {}),
                        "id": tc.get("id"),
                    }
                )
        msg_type = getattr(msg, "type", None) or msg.__class__.__name__
        if msg_type in ("tool", "ToolMessage"):
            content = _message_to_text(getattr(msg, "content", ""))
            activity.append(
                {
                    "type": "result",
                    "name": getattr(msg, "name", "tool"),
                    "preview": content[:500],
                    "length": len(content),
                    "tool_call_id": getattr(msg, "tool_call_id", None),
                }
            )
    return activity


def _extract_urls(text: str) -> list[str]:
    """Extract unique HTTP/HTTPS URLs from text while preserving order."""
    if not text:
        return []
    raw_urls = re.findall(r"https?://[^\s\)\]\>\"',]+", text)
    seen: set[str] = set()
    urls: list[str] = []
    for u in raw_urls:
        cleaned = u.rstrip(".,;:!?)")
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            urls.append(cleaned)
    return urls


def _parse_critic_feedback(feedback: str) -> dict[str, Any]:
    """Parse the exact critic format defined in agents.py into structured data."""
    parsed: dict[str, Any] = {
        "score": None,
        "score_max": 10,
        "strengths": [],
        "improvements": [],
        "verdict": "",
        "raw": feedback or "",
    }
    if not feedback:
        return parsed

    score_match = re.search(r"Score\s*:\s*(\d+(?:\.\d+)?)\s*/\s*(\d+)", feedback, re.IGNORECASE)
    if score_match:
        val = float(score_match.group(1))
        parsed["score"] = int(val) if val.is_integer() else val
        parsed["score_max"] = int(score_match.group(2))

    strengths_match = re.search(
        r"Strengths\s*:\s*(.*?)(?=Areas\s+to\s+Improve\s*:|One[\s-]+line\s+verdict\s*:|$)",
        feedback,
        re.IGNORECASE | re.DOTALL,
    )
    if strengths_match:
        for line in strengths_match.group(1).splitlines():
            clean = re.sub(r"^\s*[-*•]\s*", "", line).strip()
            if clean:
                parsed["strengths"].append(clean)

    improve_match = re.search(
        r"Areas\s+to\s+Improve\s*:\s*(.*?)(?=One[\s-]+line\s+verdict\s*:|$)",
        feedback,
        re.IGNORECASE | re.DOTALL,
    )
    if improve_match:
        for line in improve_match.group(1).splitlines():
            clean = re.sub(r"^\s*[-*•]\s*", "", line).strip()
            if clean:
                parsed["improvements"].append(clean)

    verdict_match = re.search(
        r"One[\s-]+line\s+verdict\s*:\s*(.*)",
        feedback,
        re.IGNORECASE | re.DOTALL,
    )
    if verdict_match:
        verdict_lines = [ln.strip() for ln in verdict_match.group(1).splitlines() if ln.strip()]
        parsed["verdict"] = " ".join(verdict_lines)

    return parsed


def _parse_tavily_output(raw: str) -> list[dict[str, str]]:
    """Parse formatted blocks emitted by tools.web_search into structured cards."""
    if not raw:
        return []
    items: list[dict[str, str]] = []
    for block in re.split(r"\n?----\n?", raw):
        block = block.strip()
        if not block:
            continue
        title = ""
        url = ""
        snippet = ""
        for line in block.splitlines():
            if line.startswith("Title:"):
                title = line.split(":", 1)[1].strip()
            elif line.startswith("URL:"):
                url = line.split(":", 1)[1].strip()
            elif line.startswith("Snippet:"):
                snippet = line.split(":", 1)[1].strip()
            elif snippet:
                snippet += " " + line.strip()
        if title or url or snippet:
            items.append({"title": title, "url": url, "snippet": snippet})
    return items


def _sse(event: str, data: dict[str, Any]) -> str:
    payload = json.dumps(data, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_model_metadata() -> dict[str, Any]:
    """Read real model configuration from agents.py."""
    meta = {
        "model": "unknown",
        "provider": "unknown",
        "temperature": None,
        "loaded": False,
        "error": None,
    }
    try:
        mods = _load_modules()
        llm = mods["agents"].llm
        meta["model"] = (
            getattr(llm, "model_name", None)
            or getattr(llm, "model", None)
            or "openai/gpt-oss-120b"
        )
        meta["provider"] = (
            getattr(llm, "_llm_type", None)
            or "groq"
        )
        if "groq" in str(meta["provider"]).lower():
            meta["provider"] = "groq"
        raw_temp = getattr(llm, "temperature", 0)
        if isinstance(raw_temp, (int, float)) and abs(raw_temp) < 1e-6:
            meta["temperature"] = 0
        else:
            meta["temperature"] = raw_temp
        meta["loaded"] = True
    except Exception as exc:
        meta["error"] = str(exc)
    return meta


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "timestamp": _now_iso()}


@app.get("/api/info")
async def info() -> dict[str, Any]:
    model_meta = await asyncio.to_thread(_get_model_metadata)

    tools_info: list[dict[str, str]] = [
        {
            "name": "web_search",
            "module": "tools.py",
            "provider": "Tavily API",
            "description": "Search the web for recent and reliable information on a topic. Returns Titles, URLs and snippets.",
        },
        {
            "name": "scrape_url",
            "module": "tools.py",
            "provider": "Requests + BeautifulSoup",
            "description": "Scrape and return clean text content from a given URL for deeper reading.",
        },
    ]

    if model_meta["loaded"]:
        try:
            mods = _load_modules()
            t_mod = mods["tools"]
            tools_info = [
                {
                    "name": getattr(t_mod.web_search, "name", "web_search"),
                    "module": "tools.py",
                    "provider": "Tavily API (max_results=5)",
                    "description": (getattr(t_mod.web_search, "description", "") or "").strip(),
                },
                {
                    "name": getattr(t_mod.scrape_url, "name", "scrape_url"),
                    "module": "tools.py",
                    "provider": "Requests + BeautifulSoup (3000 chars)",
                    "description": (getattr(t_mod.scrape_url, "description", "") or "").strip(),
                },
            ]
        except Exception:
            pass

    return {
        "model": model_meta,
        "env": {
            "groq_api_key_set": bool(os.getenv("GROQ_API_KEY")),
            "tavily_api_key_set": bool(os.getenv("TAVILY_API_KEY")),
        },
        "agents": [
            {
                "step": 1,
                "id": "search",
                "name": "Search Agent",
                "factory": "build_search_agent()",
                "module": "agents.py",
                "kind": "Tool-Calling Agent",
                "tools": ["web_search"],
                "role": "Discovers recent, reliable, and detailed web sources for the research topic.",
            },
            {
                "step": 2,
                "id": "reader",
                "name": "Reader Agent",
                "factory": "build_reader_agent()",
                "module": "agents.py",
                "kind": "Tool-Calling Agent",
                "tools": ["scrape_url"],
                "role": "Selects the most relevant URL from search results and scrapes deeper article content.",
            },
            {
                "step": 3,
                "id": "writer",
                "name": "Writer Chain",
                "factory": "writer_chain",
                "module": "agents.py",
                "kind": "LCEL Prompt Chain",
                "tools": [],
                "role": "Synthesizes search findings and scraped text into a structured, factual research report.",
            },
            {
                "step": 4,
                "id": "critic",
                "name": "Critic Chain",
                "factory": "critic_chain",
                "module": "agents.py",
                "kind": "LCEL Prompt Chain",
                "tools": [],
                "role": "Reviews the report strictly with a score out of 10, strengths, areas to improve, and verdict.",
            },
        ],
        "tools": tools_info,
        "pipeline": {
            "entrypoint": "run_research_pipeline(topic: str) -> dict",
            "module": "pipeline.py",
            "modes": ["stream", "classic"],
        },
    }


@app.post("/api/research")
async def research_classic(req: ResearchRequest) -> dict[str, Any]:
    """Run the untouched pipeline.run_research_pipeline(topic) function directly."""
    topic = req.topic.strip()
    if not topic:
        raise HTTPException(status_code=400, detail="Topic cannot be empty.")

    try:
        mods = _load_modules()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load project modules: {exc}")

    started = time.perf_counter()
    try:
        state = await asyncio.to_thread(mods["pipeline"].run_research_pipeline, topic)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    elapsed = round(time.perf_counter() - started, 2)
    search_text = _message_to_text(state.get("search_results", ""))
    scraped_text = _message_to_text(state.get("scraped_content", ""))
    report_text = _message_to_text(state.get("report", ""))
    feedback_text = _message_to_text(state.get("feedback", ""))

    return {
        "topic": topic,
        "mode": "classic",
        "elapsed_seconds": elapsed,
        "completed_at": _now_iso(),
        "state": {
            "search_results": search_text,
            "scraped_content": scraped_text,
            "report": report_text,
            "feedback": feedback_text,
        },
        "sources": _extract_urls(search_text + "\n" + report_text),
        "critic": _parse_critic_feedback(feedback_text),
    }


@app.post("/api/research/stream")
async def research_stream(req: ResearchRequest) -> StreamingResponse:
    """Execute the exact 4-stage pipeline from agents.py & pipeline.py with live SSE events."""
    topic = req.topic.strip()
    if not topic:
        raise HTTPException(status_code=400, detail="Topic cannot be empty.")

    async def event_generator() -> AsyncGenerator[str, None]:
        overall_start = time.perf_counter()
        state: dict[str, str] = {}
        yield _sse(
            "pipeline_start",
            {
                "topic": topic,
                "mode": "stream",
                "started_at": _now_iso(),
                "total_steps": 4,
            },
        )

        try:
            mods = _load_modules()
            agents_mod = mods["agents"]
        except Exception as exc:
            yield _sse(
                "pipeline_error",
                {"step": "init", "error": f"Failed to load project modules: {exc}", "timestamp": _now_iso()},
            )
            return

        # Step 1: Search Agent (mirrors pipeline.py lines 12-17)
        step = "search"
        yield _sse(
            "step_start",
            {
                "step": step,
                "step_number": 1,
                "title": "Search Agent",
                "detail": "Querying Tavily via web_search tool for recent, reliable sources...",
                "timestamp": _now_iso(),
            },
        )
        t0 = time.perf_counter()
        try:
            search_agent = agents_mod.build_search_agent()
            search_results = await asyncio.to_thread(
                search_agent.invoke,
                {
                    "messages": [
                        ("user", f"Find recent, reliable and detailed information about: {topic}")
                    ]
                },
            )
            messages = search_results.get("messages", [])
            state["search_results"] = _message_to_text(messages[-1].content if messages else "")
            tool_activity = _extract_tool_activity(messages)
            urls = _extract_urls(state["search_results"])
            duration = round(time.perf_counter() - t0, 2)
            yield _sse(
                "step_complete",
                {
                    "step": step,
                    "step_number": 1,
                    "duration": duration,
                    "output": state["search_results"],
                    "tool_activity": tool_activity,
                    "urls": urls,
                    "timestamp": _now_iso(),
                },
            )
        except Exception as exc:
            yield _sse(
                "pipeline_error",
                {"step": step, "error": str(exc), "timestamp": _now_iso()},
            )
            return

        # Step 2: Reader Agent (mirrors pipeline.py lines 26-35)
        step = "reader"
        yield _sse(
            "step_start",
            {
                "step": step,
                "step_number": 2,
                "title": "Reader Agent",
                "detail": "Selecting top URL and extracting deeper content via scrape_url tool...",
                "timestamp": _now_iso(),
            },
        )
        t0 = time.perf_counter()
        try:
            reader_agent = agents_mod.build_reader_agent()
            reader_results = await asyncio.to_thread(
                reader_agent.invoke,
                {
                    "messages": [
                        (
                            "user",
                            f"Based on the following search results about '{topic}', "
                            f"pick the most relevant URL and scrape it for deeper content.\n\n"
                            f"Search Results:\n{state['search_results'][:800]}",
                        )
                    ]
                },
            )
            messages = reader_results.get("messages", [])
            state["scraped_content"] = _message_to_text(messages[-1].content if messages else "")
            tool_activity = _extract_tool_activity(messages)
            duration = round(time.perf_counter() - t0, 2)
            yield _sse(
                "step_complete",
                {
                    "step": step,
                    "step_number": 2,
                    "duration": duration,
                    "output": state["scraped_content"],
                    "tool_activity": tool_activity,
                    "timestamp": _now_iso(),
                },
            )
        except Exception as exc:
            yield _sse(
                "pipeline_error",
                {"step": step, "error": str(exc), "timestamp": _now_iso()},
            )
            return

        # Step 3: Writer Chain (mirrors pipeline.py lines 43-51)
        step = "writer"
        yield _sse(
            "step_start",
            {
                "step": step,
                "step_number": 3,
                "title": "Writer Chain",
                "detail": "Synthesizing research into a structured report...",
                "timestamp": _now_iso(),
            },
        )
        t0 = time.perf_counter()
        try:
            research_combine = (
                f"SEARCH RESULTS : \n {state['search_results']} \n\n"
                f"DETAILED SCRAPED CONTENT : \n {state['scraped_content']}"
            )
            report = await asyncio.to_thread(
                agents_mod.writer_chain.invoke,
                {"topic": topic, "research": research_combine},
            )
            state["report"] = _message_to_text(report)
            duration = round(time.perf_counter() - t0, 2)
            yield _sse(
                "step_complete",
                {
                    "step": step,
                    "step_number": 3,
                    "duration": duration,
                    "output": state["report"],
                    "urls": _extract_urls(state["report"]),
                    "timestamp": _now_iso(),
                },
            )
        except Exception as exc:
            yield _sse(
                "pipeline_error",
                {"step": step, "error": str(exc), "timestamp": _now_iso()},
            )
            return

        # Step 4: Critic Chain (mirrors pipeline.py lines 60-62)
        step = "critic"
        yield _sse(
            "step_start",
            {
                "step": step,
                "step_number": 4,
                "title": "Critic Chain",
                "detail": "Evaluating accuracy, structure, depth, and sourcing...",
                "timestamp": _now_iso(),
            },
        )
        t0 = time.perf_counter()
        try:
            feedback = await asyncio.to_thread(
                agents_mod.critic_chain.invoke,
                {"report": state["report"]},
            )
            state["feedback"] = _message_to_text(feedback)
            critic_parsed = _parse_critic_feedback(state["feedback"])
            duration = round(time.perf_counter() - t0, 2)
            yield _sse(
                "step_complete",
                {
                    "step": step,
                    "step_number": 4,
                    "duration": duration,
                    "output": state["feedback"],
                    "critic": critic_parsed,
                    "timestamp": _now_iso(),
                },
            )
        except Exception as exc:
            yield _sse(
                "pipeline_error",
                {"step": step, "error": str(exc), "timestamp": _now_iso()},
            )
            return

        total_elapsed = round(time.perf_counter() - overall_start, 2)
        all_sources = _extract_urls(state.get("search_results", "") + "\n" + state.get("report", ""))
        yield _sse(
            "pipeline_complete",
            {
                "topic": topic,
                "elapsed_seconds": total_elapsed,
                "completed_at": _now_iso(),
                "sources": all_sources,
                "critic": _parse_critic_feedback(state.get("feedback", "")),
                "state": state,
            },
        )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/tools/search")
async def run_search_tool(req: SearchToolRequest) -> dict[str, Any]:
    """Run tools.web_search directly."""
    query = req.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty.")

    try:
        mods = _load_modules()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load tools module: {exc}")

    t0 = time.perf_counter()
    try:
        raw = await asyncio.to_thread(mods["tools"].web_search.invoke, {"query": query})
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    elapsed = round(time.perf_counter() - t0, 2)
    raw_text = _message_to_text(raw)
    return {
        "tool": "web_search",
        "query": query,
        "elapsed_seconds": elapsed,
        "results": _parse_tavily_output(raw_text),
        "raw": raw_text,
    }


@app.post("/api/tools/scrape")
async def run_scrape_tool(req: ScrapeToolRequest) -> dict[str, Any]:
    """Run tools.scrape_url directly."""
    url = req.url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Please enter a valid http:// or https:// URL.")

    try:
        mods = _load_modules()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load tools module: {exc}")

    t0 = time.perf_counter()
    try:
        raw = await asyncio.to_thread(mods["tools"].scrape_url.invoke, {"url": url})
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    elapsed = round(time.perf_counter() - t0, 2)
    text = _message_to_text(raw)
    return {
        "tool": "scrape_url",
        "url": url,
        "elapsed_seconds": elapsed,
        "char_count": len(text),
        "content": text,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="127.0.0.1", port=8000, reload=True)
