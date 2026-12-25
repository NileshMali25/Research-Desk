# ResearchDesk

An autonomous multi-agent research assistant powered by LangChain, Groq, and Tavily, with a FastAPI + HTML/CSS/JS web interface.

**Live Demo:** https://researchdesk-iquv.onrender.com/

---

## How It Works

ResearchDesk runs a 4-stage research pipeline (`pipeline.py` & `agents.py`) using `openai/gpt-oss-120b` via Groq:

1. **Search Agent** (`build_search_agent`) — Queries Tavily via the `web_search` tool to find recent, reliable sources and snippets.
2. **Reader Agent** (`build_reader_agent`) — Selects the most relevant URL from the search results and extracts clean article text via `scrape_url` (`requests` + `BeautifulSoup`).
3. **Writer Chain** (`writer_chain`) — Synthesizes search results and scraped content into a structured Markdown report (*Introduction*, *Key Findings*, *Conclusion*, *Sources*).
4. **Critic Chain** (`critic_chain`) — Evaluates the report and returns a score out of 10, strengths, areas to improve, and a one-line verdict.

---

## Project Structure

```text
├── agents.py           # LLM setup, Search & Reader agents, Writer & Critic chains
├── tools.py            # Tavily web_search and BeautifulSoup scrape_url tools
├── pipeline.py         # CLI research pipeline entrypoint (run_research_pipeline)
├── app.py              # FastAPI server & SSE streaming API
├── static/
│   ├── index.html      # Web UI
│   ├── styles.css      # Styling
│   └── app.js          # Frontend SSE & Markdown rendering
├── render.yaml         # Render deployment blueprint
└── requirements.txt    # Core Python dependencies
```

---

## Running Locally

1. **Clone the repository:**
   ```bash
   git clone https://github.com/NileshMali25/Research-Desk.git
   cd Research-Desk
   ```

2. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   pip install fastapi uvicorn
   ```

3. **Configure environment variables:**
   Create a `.env` file in the project root:
   ```env
   GROQ_API_KEY=your_groq_api_key
   TAVILY_API_KEY=your_tavily_api_key
   ```

4. **Start the web app:**
   ```bash
   uvicorn app:app --reload
   ```
   Open http://127.0.0.1:8000 in your browser.

5. **Or run via CLI:**
   ```bash
   python pipeline.py
   ```

---

## Deployment (Render)

This repository includes [render.yaml](render.yaml) for one-click Blueprint deployment on [Render](https://render.com):
- **Build Command:** `pip install -r requirements.txt && pip install fastapi uvicorn`
- **Start Command:** `uvicorn app:app --host 0.0.0.0 --port $PORT`
- **Health Check:** `/api/health`
- **Required Env Vars:** `GROQ_API_KEY`, `TAVILY_API_KEY`
